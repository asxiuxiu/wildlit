import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Topic, TopicAction, TopicSource, TopicStart, TopicTurn } from '@inkframe/shared';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';
import { updateRun, useTopicRuns } from './runs';
import { Icon } from '../workbench/Icon';
import { createPortal } from 'react-dom';
import { develop } from './develop';
import { approaches } from './Guide';
import type { Guide } from '../store';
import { install, readLocal, storeLocal, topicKey, useTopic, useTopicDirectory, type StudioView } from './topics';
import { DeleteTopic, TopicSettings } from './TopicList';
import { Talk } from './Talk';
import { useTopicModel } from './TopicModel';
import { useTopicPersonas } from './TopicPersona';
import { IdeaBoard } from './IdeaBoard';
import { useMediaJobs, mediaKey } from './mediaSession';
import { References } from './References';
import '../styles/studio.css';

export function StudioPage({ view }: { view: StudioView }) {
  const [draftId] = useState(() => crypto.randomUUID());
  const lookup = !!view.planId && !view.id;
  const plan = useTopicDirectory({scope:'all',planId:view.planId,limit:1},lookup);
  const id = view.id ?? plan.items[0]?.id ?? draftId;
  const active = useUi(s => s.activeTopic === id);
  // 新对话在第一次保存前只订阅缓存，不向服务器查询一个尚不存在的 ID。
  const current = useTopic(id,id !== draftId || active);
  const workspace = useWorkspaceStatus();
  if ((current.isError && !current.data) || (lookup && plan.isError && !plan.data) || workspace.isError) return <div className="empty" role="alert">未能读取话题。
    <button className="btn" onClick={() => {
      if (current.isError) void current.refetch();
      if (plan.isError) void plan.refetch();
      if (workspace.isError) void workspace.refetch();
    }}>重试</button></div>;
  if (current.isLoading || (lookup && plan.isPending) || !workspace.data) return <div className="skeleton" style={{ height: 120 }} aria-label="读取谈话" />;
  if (current.data === null) return <div className="empty">话题已移除。
    <button className="btn" onClick={() => useUi.getState().setView({ kind:'studio',purpose:view.purpose })}>回到话题</button></div>;
  return <Studio view={view} id={id} topic={current.data} workspace={workspace.data.dataDir} />;
}

function Studio({ view, id, topic, workspace }: { view: StudioView; id:string; topic: Topic | undefined; workspace: string }) {
  const purpose = topic?.purpose ?? view.purpose;
  const [host,setHost] = useState<HTMLElement|null>(null);
  useLayoutEffect(()=>setHost(document.getElementById('conversation-tools')),[]);
  const plan = purpose === 'plan';
  const setView = useUi(s => s.setView);
  const prefix = 'inkframe:studio:' + workspace + ':' + purpose + ':';
  const base = prefix + (topic?.id ?? view.planId ?? 'new');
  // 旧首页曾分开暂存两份草稿。保留各自的键，避免升级时合并或覆盖用户未发出的文字。
  const previousDraft = !topic && !plan && !view.sources?.length && !view.planId &&
    !!readLocal('inkframe:studio:'+workspace+':plan:new:draft:');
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
  const [panel, show] = useState<'talk'|'board'>(view.target && topic?.ideas.some(i => i.id === view.target) ? 'board' : 'talk');
  const [expanded, expand] = useState(() => readLocal(base + ':board') === 'open');
  const [compact, setCompact] = useState(() => window.innerWidth < 960);
  const [settings, configure] = useState(false);
  const [space, openSpace] = useState<'references'>();
  const [deleteId, confirmDelete] = useState('');
  const deleting = topic?.id === deleteId ? topic : undefined;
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
  const guideKey = base+':guide:'+branch;
  function remembered(name:string) {
    const saved=readLocal(base+':guide:'+name);
    return (Object.keys(approaches) as Guide[]).find(g=>g===saved) ??
      (!saved ? topic?.turns.filter(t=>!t.cleared&&!t.excluded&&t.branch===name).at(-1)?.guide : undefined);
  }
  const [guide, direct] = useState<Guide|undefined>(()=>view.guide ?? remembered(branch));
  const [message, setText] = useState(() => readLocal(draftKey) || view.initial || '');
  useEffect(()=>{
    if (view.initial && !readLocal(draftKey) && !storeLocal(draftKey,view.initial)) flag(true);
    if (view.guide) storeLocal(guideKey,view.guide);
  },[]);
  const [replyTo, setReplyTo] = useState(() => readLocal(draftKey) ? readLocal(replyKey) : '');
  const [unsaved, flag] = useState(false);
  const [cycle, reset] = useState(0);
  const onBoard = !!topic && (expanded || panel === 'board') && (plan || !!topic.ideas.length || panel === 'board');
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
      storeLocal(base + ':board',expanded ? 'open' : '');
    }
  },[topic,base,prefix,branch,id,expanded]);
  useEffect(() => {
    if (topic) useUi.setState(({view:v})=>({ activeTopic: topic.id,
      ...(v.kind==='studio' && v.purpose!==topic.purpose ? {view:{...v,purpose:topic.purpose}} : {}) }));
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
    direct(remembered(name));
    useUi.setState(({view})=>view.kind==='studio'?{view:{...view,id,branch:name,guide:undefined,initial:undefined,sources:undefined,target:undefined}}:{});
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
  useEffect(()=>{
    function escape(e:KeyboardEvent) {
      if (e.key==='Escape' && !e.defaultPrevented && !e.isComposing && compact && panel==='board' && !document.querySelector('.overlay, :popover-open')) focusComposer();
    }
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[compact,panel]);
  async function fork(turnId:string, name:string) {
    if (!topic || busy || unsaved) throw new Error('请等这轮内容保存完成。');
    if (topic.branches.includes(name)) throw new Error('这个分支名已经用过，请换一个。');
    const saved=await develop(topic,workspace,{id:turnId,name});
    if (mounted.current) setView({kind:'studio',purpose:'plan',id:saved.id,branch:name,guide:topic.turns.find(t=>t.id===turnId)?.guide,target:turnId});
  }
  async function switchGuide(next?:Guide) {
    if (!topic || busy || unsaved) return;
    fail('');
    const start = next && !message.trim() ? approaches[next].start : '';
    if (!plan && next) {
      wait('正在保留这段对话');
      try {
        const saved = await develop(topic,workspace,{id:topic.turns.at(-1)?.id});
        if (mounted.current) setView({kind:'studio',id:saved.id,purpose:'plan',guide:next,branch,
          initial:message || start, sources, back:view.back});
      } catch (e) { fail(errorText(e)); }
      finally { wait(''); }
      return;
    }
    if (!storeLocal(guideKey,next ?? 'chat')) fail('未能记住本次方向，重新进入时请确认。');
    direct(next);
    const preset = guide && message===approaches[guide].start;
    if (preset || start) write(next?approaches[next].start:'','');
    focusComposer();
  }
  async function remove(item: Topic, purge: boolean) {
    if (useMediaJobs.getState()[item.id]?.pending) throw new Error('这段对话还在生成影像，请等待完成，或先在「影像」里停止。');
    if (busy || useTopicRuns.getState().pending[item.id]) throw new Error('正在处理对话，请稍后重试。');
    try {
      await api.deleteTopic(item,purge);
    } catch (e) {
      await queryClient.invalidateQueries({ queryKey:['topics'] });
      throw e;
    }
    for (const mode of ['collect','plan']) {
      const path = 'inkframe:studio:'+workspace+':'+mode+':'+item.id+':';
      for (const key of Object.keys(localStorage)) if (key.startsWith(path)) storeLocal(key,'');
    }
    if (readLocal(prefix + 'last') === item.id) storeLocal(prefix + 'last','');
    confirmDelete('');
    if (item.id === id) setView({ kind:'studio', purpose:'collect', target:crypto.randomUUID() });
    else attach(current => current.filter(s => s.kind !== 'topic' || (s.id !== item.id && !s.roots?.includes(item.id))));
    updateRun(item.id);
    queryClient.removeQueries({ queryKey:mediaKey(item.id) });
    useUi.getState().forgetViews(entry => (entry.kind === 'studio' || entry.kind === 'trails' || entry.kind === 'world' || entry.kind === 'media') && entry.id === item.id);
    queryClient.removeQueries({queryKey:topicKey(item.id)});
    queryClient.removeQueries({ queryKey:['topic-sources'] });
    queryClient.removeQueries({ queryKey:['topic-preview'] });
    for (const key of ['topics','records','book-index','topic-memory']) void queryClient.invalidateQueries({ queryKey:[key] });
    requestAnimationFrame(() => {
      const target = '#studio-input';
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
        const originKey=base+':origin:'+branch;
        if (input.origin && readLocal(originKey)===JSON.stringify(input.origin)) storeLocal(originKey,'');
        storeLocal(base + ':skip-recall:' + branch,'');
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
  function appendDraft(value:string) {
    openSpace(undefined);
    write(value);
    focusComposer();
  }
  const inspect = (turnId: string) => {
    show('talk');
    if (target !== turnId) jump(turnId);
    else requestAnimationFrame(() => {
      const item = document.getElementById('turn-' + turnId);
      item?.focus({ preventScroll:true });
      item?.scrollIntoView({ block:'center' });
    });
  };
  const heading = topic?.title ?? '新对话';
  const boardLabel = boardOpen && compact ? '返回对话' : '画布' + (count?' · '+ count:'');
  const blocked = !!busy || unsaved;
  return <div className="studio" data-testid="studio" data-panel={panel} data-board={onBoard}>
    <div className="studio-workspace">
      {host && createPortal(<div className="studio-header">
        {view.back && <button className="icon-button" title="返回来处" aria-label="返回来处" onClick={() => setView(view.back!)}><Icon name="reply" /></button>}
        <h1 title={heading}>{heading}</h1>
        {topic && <>
          <button className="icon-button" aria-label="管理" title="对话设置、归档与删除" disabled={!!busy} onClick={() => configure(true)}><Icon name="more" /></button>
          <span className="spacer"/>
          <button className="studio-board-toggle" title="这段对话的灵感脉络" aria-label="查看脉络"
            onClick={()=>setView({kind:'trails',id})}><Icon name="trail"/><span>脉络</span></button>
          {plan && <button className="studio-board-toggle" title="构思稿" aria-label="构思稿" disabled={blocked}
            onClick={() => setView({ kind:'world',id,branch,direction:guide,pendingSources:sources.length ? {branch,items:sources} : undefined })}><Icon name="note" /><span>构思稿</span></button>}
          <button className="studio-board-toggle" title="参考板" aria-label="参考板" aria-haspopup="dialog" disabled={!!busy}
            onClick={() => openSpace('references')}><Icon name="paperclip" /><span>参考板</span></button>
          {plan && <button className="studio-board-toggle" title="影像" aria-label="影像" disabled={blocked}
            onClick={()=>setView({kind:'media',type:guide==='video'?'video':'image',id,branch,direction:guide})}><Icon name="frames"/><span>影像</span></button>}
          <button className="studio-board-toggle" aria-pressed={boardOpen} title={boardLabel} aria-label={boardLabel} onClick={() => {
            if (compact) show(boardOpen ? 'talk' : 'board');
            else { expand(!onBoard); show(!onBoard ? 'board' : 'talk'); }
          }}><span>{boardLabel}</span><Icon name="panelRight" /></button>
        </>}
      </div>,host)}
      <div className="studio-layout">
        <section className="studio-main">
          {topic?.question && <div className="studio-branches"><strong>上次留下的问题</strong>　{topic.question}</div>}
          {topic && plan && (!!focus || !!topic.branches.length) && <div className="studio-branches ink-actions">
            <select className="select" aria-label="讨论范围" value={branch} disabled={!!busy || unsaved} onChange={e => choose(e.target.value)}>
              <option value="">全局 · 共同前提</option>{topic.branches.map(name => <option key={name} value={name}>分支 · {name}</option>)}
            </select>
            {focus && <button className="quick-chip" onClick={() => setFocus('')}>仅讨论「{topic.ideas.find(i => i.id === focus)?.body.slice(0,14)}」 ×</button>}
            {!focus && <span className="meta">{branch ? '沿用分岔前的对话与共享决定' : '不发送其他分支的私有谈话'}</span>}
          </div>}
          {error && <div role="alert" className="studio-alert">{error} <button className="btn-text" onClick={() => { fail(''); if (!pending) updateRun(id); }}>知道了</button></div>}
          <Talk {...{ previousDraft, guide, switchGuide, fork, topic, purpose, branch, focus, target, busy, message, replyTo, write, unsaved, sources, attach, send, edit, inspect, cycle, id, base, autoNews, changeAutoNews }}
            planId={view.planId ?? topic?.planId} models={models} personas={personas} running={!!pending?.stoppable} stop={() => pending?.controller.abort()} />
        </section>
        {topic && onBoard && <IdeaBoard {...{ topic, branch, edit, inspect, busy, choose, base }} target={view.target}
          discuss={idea => { if (idea.branch && idea.branch !== branch) choose(idea.branch); setFocus(idea.id); focusComposer(); }} />}
      </div>
    </div>
    {topic && space === 'references' && <References model={models.current} key={topic.id} topicId={topic.id} draft={message}
      onDraft={appendDraft} onClose={() => openSpace(undefined)} />}
    {settings && topic && <TopicSettings {...{ topic, edit }} model={models.current} onDelete={() => {configure(false); confirmDelete(topic.id);}} onClose={() => configure(false)} />}
    {deleting && <DeleteTopic topic={deleting} remove={remove} onClose={() => confirmDelete('')} />}
  </div>;
}
