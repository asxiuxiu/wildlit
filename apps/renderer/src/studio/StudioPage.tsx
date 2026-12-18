import { useEffect, useRef, useState } from 'react';
import type { Topic, TopicAction, TopicSource, TopicStart, TopicTurn } from '@inkframe/shared';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';
import { updateRun, useTopicRuns } from './runs';
import { Icon } from '../workbench/Icon';
import { modifier } from '../lib/shortcut';
import { install, readLocal, storeLocal, useTopics, type StudioView } from './topics';
import { DeleteTopic, TopicList, TopicSettings } from './TopicList';
import { Talk } from './Talk';
import { useTopicModel } from './TopicModel';
import { useTopicPersonas } from './TopicPersona';
import { IdeaBoard } from './IdeaBoard';
import '../styles/studio.css';

export function StudioPage({ view }: { view: StudioView }) {
  const list = useTopics();
  const workspace = useWorkspaceStatus();
  if (list.isError || workspace.isError) return <div className="empty" role="alert">未能读取话题。
    <button className="btn" onClick={() => { void list.refetch(); void workspace.refetch(); }}>重试</button></div>;
  if (!list.data || !workspace.data) return <div className="skeleton" style={{ height: 120 }} aria-label="读取谈话" />;
  const topic = list.data.find(t => view.id ? t.id === view.id : view.planId && t.planId === view.planId);
  if (!topic && view.id) return <div className="empty">话题已移除。
    <button className="btn" onClick={() => useUi.getState().setView({ kind:'studio',purpose:view.purpose })}>回到话题</button></div>;
  return <Studio view={view} topics={list.data} initial={topic} workspace={workspace.data.dataDir} />;
}

function Studio({ view, topics, initial, workspace }: { view: StudioView; topics: Topic[]; initial: Topic | undefined; workspace: string }) {
  const { purpose } = view;
  const plan = purpose === 'plan';
  const setView = useUi(s => s.setView);
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const topic = topics.find(t => t.id === id);
  const prefix = 'inkframe:studio:' + workspace + ':' + purpose + ':';
  const base = prefix + (topic?.id ?? view.planId ?? 'new');
  const newsKey = 'inkframe:studio:' + workspace + ':auto-news';
  const [autoNews, setAutoNews] = useState(() => readLocal(newsKey) === 'yes');
  function changeAutoNews(enabled: boolean) {
    setAutoNews(enabled);
    if (!storeLocal(newsKey,enabled ? 'yes' : '')) {
      useUi.getState().showToast({ message:'未能保存自动查新闻偏好。下次打开话题时，请确认开关状态。' });
    }
  }
  const models = useTopicModel(base);
  const personas = useTopicPersonas(base,workspace);
  const [branch, branchState] = useState(() => view.branch ?? readLocal(base + ':branch'));
  const [focus, setFocus] = useState('');
  const [target, jump] = useState(view.target ?? '');
  const [panel, show] = useState<'list'|'talk'|'board'>(view.target && topic?.ideas.some(i => i.id === view.target) ? 'board' : 'talk');
  const [expanded, expand] = useState(() => readLocal(base + ':collapsed') !== 'yes');
  const [compact, setCompact] = useState(() => window.innerWidth < 960);
  const [collapsed, collapse] = useState(() => readLocal(prefix + 'hide-list') === 'yes');
  const [searchRequest, search] = useState(0);
  const [settings, configure] = useState(false);
  const [deleteId, confirmDelete] = useState('');
  const deleting = topics.find(t => t.id === deleteId);
  const [sources, attach] = useState<TopicSource[]>(view.sources ?? []);
  const [saving, wait] = useState('');
  const [editError, fail] = useState('');
  const pending = useTopicRuns(state => state.pending[id]);
  const busy = pending?.label ?? saving;
  const runError = useTopicRuns(state => state.errors[id]);
  const error = editError || runError;
  const mounted = useRef(true);
  const draftKey = base + ':draft:' + branch;
  const replyKey = base + ':replyTo:' + branch;
  const [message, setText] = useState(() => readLocal(draftKey) || view.initial || '');
  const [replyTo, setReplyTo] = useState(() => readLocal(draftKey) ? readLocal(replyKey) : '');
  const [unsaved, flag] = useState(false);
  const [cycle, reset] = useState(0);
  const onBoard = !!topic && (expanded || panel === 'board') && (plan || !!topic.ideas.length || panel === 'board');
  const listOpen = compact ? panel === 'list' : !collapsed;
  const boardOpen = compact ? panel === 'board' : onBoard;
  const count = topic?.ideas.filter(i => i.state !== 'parked' && i.state !== 'wrong' && (!branch || !i.branch || i.branch === branch)).length ?? 0;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  },[]);
  useEffect(() => {
    if (topic) {
      storeLocal(prefix + 'last',id);
      storeLocal(base + ':branch',branch);
      storeLocal(base + ':collapsed',expanded ? '' : 'yes');
    }
  },[topic,base,prefix,branch,id,expanded]);
  useEffect(() => {
    if (topic) useUi.setState({ activeTopic: topic.id });
  }, [topic?.id]);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 959px)');
    const resize = () => { setCompact(query.matches); show('talk'); };
    query.addEventListener('change', resize);
    return () => query.removeEventListener('change', resize);
  }, []);
  function write(value: string, targetId?: string) {
    const next = targetId ?? (value.trim() ? replyTo : '');
    setText(value);
    setReplyTo(next);
    const saved = storeLocal(draftKey,value);
    flag(!saved || !storeLocal(replyKey,next));
  }
  function choose(name: string) {
    if (busy || unsaved) return;
    setFocus('');
    branchState(name);
    const draft = readLocal(base + ':draft:' + name);
    setText(draft);
    setReplyTo(draft ? readLocal(base + ':replyTo:' + name) : '');
    attach([]);
    reset(cycle + 1);
  }
  async function edit(action: TopicAction) {
    if (!topic || busy) return false;
    fail('');
    wait('正在保存');
    try {
      const next = await api.changeTopic(topic,action);
      install(next);
      if (action.op === 'branch') choose(action.remove ? '' : action.name);
      return true;
    } catch (e) { fail(errorText(e)); return false; }
    finally { wait(''); }
  }
  function focusComposer() {
    show('talk');
    requestAnimationFrame(() => document.getElementById('studio-input')?.focus({ preventScroll:true }));
  }
  function toggleList(open: boolean, focusToggle = true) {
    if (compact) {
      show(open ? 'list' : 'talk');
      if (focusToggle) requestAnimationFrame(() => document.querySelector<HTMLElement>(open ? '.studio-close-list' : '.studio-list-toggle')?.focus());
    } else {
      collapse(!open);
      storeLocal(prefix + 'hide-list', open ? '' : 'yes');
    }
  }
  const fresh = () => {
    if (!topic && !view.sources?.length && !view.planId) { focusComposer(); return; }
    setView({ kind:'studio', purpose, target:crypto.randomUUID() });
  };
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.isComposing || e.repeat || document.querySelector('.overlay, :popover-open')) return;
      if (e.key === 'Escape' && compact && panel !== 'talk' && !e.defaultPrevented) {
        e.preventDefault();
        if (panel === 'list') toggleList(false);
        else focusComposer();
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      switch (e.key.toLowerCase()) {
        case 'f': e.preventDefault(); toggleList(true, false); search(n => n + 1); break;
        case 'b': e.preventDefault(); toggleList(!listOpen); break;
        case 'n': e.preventDefault(); fresh(); break;
      }
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [compact, panel, listOpen, topic, view, prefix]);
  async function remove(item: Topic, purge: boolean) {
    if (busy || useTopicRuns.getState().pending[item.id]) throw new Error('正在处理对话，请稍后重试。');
    try {
      await api.deleteTopic(item,purge);
    } catch (e) {
      await queryClient.invalidateQueries({ queryKey:['topics'] });
      throw e;
    }
    const path = prefix + item.id + ':';
    for (const key of Object.keys(localStorage)) if (key.startsWith(path)) storeLocal(key,'');
    if (readLocal(prefix + 'last') === item.id) storeLocal(prefix + 'last','');
    confirmDelete('');
    if (item.id === id) setView({ kind:'studio', purpose, target:crypto.randomUUID() });
    else attach(current => current.filter(s => s.kind !== 'topic' || (s.id !== item.id && !s.roots?.includes(item.id))));
    updateRun(item.id);
    useUi.getState().forgetViews(entry => entry.kind === 'studio' && entry.id === item.id);
    queryClient.setQueryData<Topic[]>(['topics'],old => old?.filter(t => t.id !== item.id));
    queryClient.removeQueries({ queryKey:['topic-sources'] });
    queryClient.removeQueries({ queryKey:['topic-preview'] });
    for (const key of ['topics','records','book-index','topic-memory']) void queryClient.invalidateQueries({ queryKey:[key] });
    requestAnimationFrame(() => {
      const target = panel === 'list' && item.id !== id ? '.studio-close-list' : '#studio-input';
      document.querySelector<HTMLElement>(target)?.focus();
    });
  }
  async function send(input: TopicStart | TopicTurn, task: 'reply'|'organize' = 'reply', newsQuery?: string) {
    if (busy || useTopicRuns.getState().pending[id]) return;
    if (input.chat && task === 'reply' && !personas.request) return;
    const model = models.current?.ref;
    const request = new AbortController();
    const progress = (label: string, stoppable: boolean) => updateRun(id, { controller:request, label, stoppable });
    fail('');
    progress('正在保存原话', false);
    let failure = '';
    try {
      let current = topic;
      if ('turnId' in input) {
        current = await api.startTurn(input);
        install(current);
        // 原话成功落库后再清理提交的草稿，不覆盖在别处继续输入的新内容。
        if ((readLocal(draftKey) || view.initial) === input.message) {
          storeLocal(draftKey,'');
          storeLocal(replyKey,'');
          storeLocal(base + ':news:' + branch,'');
        }
        if (mounted.current) {
          models.saved(prefix + current.id);
          personas.saved(prefix + current.id);
          setText(''); setReplyTo(''); attach([]); flag(false); reset(c => c + 1);
        }
      }
      if (!current || !input.chat || !model || request.signal.aborted) return;
      const turnId = 'turnId' in input ? input.turnId : input.id;
      const run = async (t: Topic, step: 'reply' | 'organize') => {
        const search = step === 'reply' && newsQuery;
        const automatic = step === 'reply' && !search && autoNews && !input.sources.length;
        const retryKey = prefix + id + ':news-retry:' + turnId;
        if (search) storeLocal(retryKey,search);
        progress(search ? '正在查找、阅读报道并回复' : automatic ? '正在回复，必要时会查阅新闻' :
          step === 'reply' ? '正在回复' : '回复已保存，正在整理', true);
        const updated = await api.runTopic(id,{ ...model, revision:t.revision, turnId, task:step,
          ...(search ? { newsQuery:search } : automatic ? { autoNews:true } : {}),
          ...(step === 'reply' && personas.request ? { persona:personas.request } : {}) },request.signal);
        if (search) storeLocal(retryKey,'');
        install(updated);
        return updated;
      };
      if (task === 'reply') current = await run(current,'reply');
      if (!request.signal.aborted && !current.paused && !current.turns.find(t => t.id === turnId)?.done) await run(current,'organize');
    } catch (e) {
      failure = request.signal.aborted ? '已停止。原话保留，可以继续写或重试。' : errorText(e);
      void queryClient.invalidateQueries({ queryKey:['topics'] });
      if (task === 'reply' && mounted.current) void personas.library.refetch();
    } finally { updateRun(id,undefined,failure); }
  }
  const navigate = (next: StudioView) => {
    if (next.id === id && !next.target) { focusComposer(); return; }
    if (next.id === id && next.target && next.branch === branch && topic?.turns.some(t => t.id === next.target)) {
      inspect(next.target);
      return;
    }
    if (next.id === id && next.target && next.target === view.target && next.branch === branch && topic?.ideas.some(i => i.id === next.target)) {
      show('board');
      expand(true);
      return;
    }
    setView(next);
  };
  const inspect = (turnId: string) => {
    show('talk');
    if (target !== turnId) jump(turnId);
    else requestAnimationFrame(() => {
      const item = document.getElementById('turn-' + turnId);
      item?.focus({ preventScroll:true });
      item?.scrollIntoView({ block:'center' });
    });
  };
  const heading = topic?.title ?? (plan ? '新构思' : '新话题');
  const listLabel = plan ? '作品' : '话题';
  const newLabel = plan ? '＋ 新构思' : '＋ 新话题';
  const deleteLabel = plan ? '删除构思' : '删除话题';
  const boardLabel = boardOpen && compact ? '返回对话' : (plan ? '画布' : '发现') + ' · ' + count;
  return <div className="studio" data-testid="studio" data-panel={panel} data-list={listOpen} data-board={onBoard}>
    <TopicList topics={topics} purpose={purpose} active={id} navigate={navigate} prefix={prefix} busy={!!busy}
      onDelete={t => confirmDelete(t.id)} fresh={fresh} close={() => toggleList(false)} searchRequest={searchRequest} />
    <div className="studio-workspace">
      <header className="studio-header">
        <button className="icon-button studio-list-toggle" aria-expanded={listOpen} aria-controls="studio-history"
          aria-label={compact ? listLabel : (listOpen ? '收起' : '展开') + listLabel + '列表'}
          title={(listOpen ? '收起' : '展开') + listLabel + '列表（' + modifier + '+B）'} onClick={() => toggleList(!listOpen)}>
          <Icon name="panelLeft" />
        </button>
        {!listOpen && <button className="icon-button" aria-label={newLabel} title={newLabel} onClick={fresh}><Icon name="newChat" /></button>}
        {view.back && <button className="icon-button" title="返回来处" aria-label="返回来处" onClick={() => setView(view.back!)}><Icon name="reply" /></button>}
        <h1 title={heading}>{heading}</h1>
        {topic && <>
          <button className="icon-button studio-remove" aria-label={deleteLabel} title={deleteLabel} disabled={!!busy} onClick={() => confirmDelete(topic.id)}><Icon name="trash" /></button>
          <button className="icon-button" aria-label="管理" title="管理话题" disabled={!!busy} onClick={() => configure(true)}><Icon name="settings" /></button>
          <button className="studio-board-toggle" aria-pressed={boardOpen} title={boardLabel} aria-label={boardLabel} onClick={() => {
            if (compact) show(boardOpen ? 'talk' : 'board');
            else { expand(!onBoard); show(!onBoard ? 'board' : 'talk'); }
          }}><span>{boardLabel}</span><Icon name="panelRight" /></button>
        </>}
      </header>
      <div className="studio-layout">
        <section className="studio-main">
          {topic?.question && <div className="studio-branches"><strong>上次留下的问题</strong>　{topic.question}</div>}
          {topic && plan && <div className="studio-branches ink-actions">
            <select className="select" aria-label="讨论范围" value={branch} disabled={!!busy || unsaved} onChange={e => choose(e.target.value)}>
              <option value="">全局 · 共同前提</option>{topic.branches.map(name => <option key={name} value={name}>分支 · {name}</option>)}
            </select>
            {focus && <button className="quick-chip" onClick={() => setFocus('')}>仅讨论「{topic.ideas.find(i => i.id === focus)?.body.slice(0,14)}」 ×</button>}
            {!focus && <span className="meta">{branch ? '只带本分支和共享决定' : '不发送其他分支的私有谈话'}</span>}
          </div>}
          {error && <div role="alert" className="studio-alert">{error} <button className="btn-text" onClick={() => { fail(''); if (!pending) updateRun(id); }}>知道了</button></div>}
          <Talk {...{ topic, topics, purpose, branch, focus, target, busy, message, replyTo, write, unsaved, sources, attach, send, edit, inspect, cycle, id, base, autoNews, changeAutoNews }}
            planId={view.planId ?? topic?.planId} models={models} personas={personas} running={!!pending?.stoppable} stop={() => pending?.controller.abort()} />
        </section>
        {topic && onBoard && <IdeaBoard {...{ topic, topics, branch, edit, inspect, busy, choose, base }} target={view.target}
          discuss={idea => { if (idea.branch && idea.branch !== branch) choose(idea.branch); setFocus(idea.id); focusComposer(); }} />}
      </div>
    </div>
    {settings && topic && <TopicSettings {...{ topic, edit }} onDelete={() => confirmDelete(topic.id)} onClose={() => configure(false)} />}
    {deleting && <DeleteTopic topic={deleting} topics={topics} remove={remove} onClose={() => confirmDelete('')} />}
  </div>;
}
