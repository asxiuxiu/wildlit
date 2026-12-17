import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Topic, TopicAction, TopicSource, TopicStart, TopicTurn } from '@inkframe/shared';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';
import { install, readLocal, storeLocal, useTopics, type StudioView } from './topics';
import { TopicList, TopicSettings } from './TopicList';
import { Talk } from './Talk';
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
  const model = useQuery({ queryKey: ['default-model'], queryFn: api.getDefaultModel, staleTime: 0 });
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const topic = topics.find(t => t.id === id);
  const prefix = 'inkframe:studio:' + workspace + ':' + purpose + ':';
  const base = prefix + (topic?.id ?? view.planId ?? 'new');
  const [branch, branchState] = useState(() => view.branch ?? readLocal(base + ':branch'));
  const [focus, setFocus] = useState('');
  const [target, jump] = useState(view.target ?? '');
  const [panel, show] = useState<'list'|'talk'|'board'>(view.target && topic?.ideas.some(i => i.id === view.target) ? 'board' : 'talk');
  const [expanded, expand] = useState(() => readLocal(base + ':collapsed') !== 'yes');
  const [settings, configure] = useState(false);
  const [sources, attach] = useState<TopicSource[]>(view.sources ?? []);
  const [busy, wait] = useState('');
  const [error, fail] = useState('');
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const draftKey = base + ':draft:' + branch;
  const [message, setText] = useState(() => readLocal(draftKey) || view.initial || '');
  const [unsaved, flag] = useState(false);
  const [cycle, reset] = useState(0);
  const onBoard = !!topic && (expanded || panel === 'board') && (plan || !!topic.ideas.length || panel === 'board');
  const count = topic?.ideas.filter(i => i.state !== 'parked' && i.state !== 'wrong' && (!branch || !i.branch || i.branch === branch)).length ?? 0;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  },[]);
  useEffect(() => {
    if (topic) {
      storeLocal(prefix + 'last',id);
      storeLocal(base + ':branch',branch);
      storeLocal(base + ':collapsed',expanded ? '' : 'yes');
    }
  },[topic,base,prefix,branch,id,expanded]);
  function write(value: string) {
    setText(value);
    flag(!storeLocal(draftKey,value));
  }
  function choose(name: string) {
    if (busy || unsaved) return;
    setFocus('');
    branchState(name);
    setText(readLocal(base + ':draft:' + name));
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
  const fresh = () => {
    if (!topic && !view.sources?.length && !view.planId) { show('talk'); document.getElementById('studio-input')?.focus(); return; }
    setView({ kind:'studio', purpose, target:crypto.randomUUID() });
  };
  async function remove(purge: boolean) {
    if (!topic) return;
    try {
      await api.deleteTopic(topic,purge);
      for (const key of Object.keys(localStorage)) if (key.startsWith(base + ':')) storeLocal(key,'');
      queryClient.removeQueries({ queryKey:['topic-sources'] });
      await queryClient.invalidateQueries({ queryKey:['topics'] });
      setView({ kind:'studio', purpose, target:crypto.randomUUID() });
    } catch (e) { fail(errorText(e)); }
  }
  async function send(input: TopicStart | TopicTurn, task: 'reply'|'organize' = 'reply') {
    if (busy || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    fail('');
    wait('正在保存原话');
    try {
      let current = topic;
      if ('turnId' in input) {
        current = await api.startTurn(input);
        install(current);
        storeLocal(draftKey,'');
        if (!mounted.current) return;
        setText(''); attach([]); flag(false); reset(c => c + 1);
      }
      if (!current || !input.chat || !model.data || request.signal.aborted) return;
      const turnId = 'turnId' in input ? input.turnId : input.id;
      const run = async (t: Topic, step: 'reply' | 'organize') => {
        wait(step === 'reply' ? '正在听你说' : '回复已保存，正在整理');
        const updated = await api.runTopic(id,{ ...model.data!, revision:t.revision, turnId, task:step },request.signal);
        install(updated);
        return updated;
      };
      if (task === 'reply') current = await run(current,'reply');
      if (!request.signal.aborted && !current.paused && !current.turns.find(t => t.id === turnId)?.done) await run(current,'organize');
    } catch (e) {
      fail(request.signal.aborted ? '已停止。原话保留，可以继续写或重试。' : errorText(e));
      void queryClient.invalidateQueries({ queryKey:['topics'] });
    } finally { wait(''); controller.current = null; }
  }
  const navigate = (next: StudioView) => {
    if (next.id === id && next.target) { jump(next.target); show('talk'); return; }
    setView(next);
  };
  const inspect = (turnId: string) => { jump(turnId); show('talk'); };
  const heading = topic?.title ?? (plan ? '新的构思' : '新话题');
  return <div className="studio" data-testid="studio" data-panel={panel} data-board={onBoard}>
    <header className="studio-header">
      {view.back && <button className="btn-text" onClick={() => setView(view.back!)}>返回来处</button>}
      <button className="btn btn-sm studio-list-toggle" onClick={() => show(panel === 'list' ? 'talk' : 'list')}>{panel === 'list' ? '返回对话' : plan ? '作品' : '话题'}</button>
      <button className="btn btn-sm" onClick={fresh}>＋ {plan ? '新构思' : '新话题'}</button>
      <h1 title={heading}>{heading}</h1>
      {topic && <button className="btn-text" onClick={() => configure(true)}>管理</button>}
      <button className="btn-text" onClick={() => setView(plan ? { kind:'plan' } : { kind:'collection' })}>{plan ? '手写构思与模板' : '记录与方法'}</button>
      {topic && <button className="btn btn-sm" aria-pressed={onBoard} onClick={() => {
        const next = window.matchMedia('(max-width: 959px)').matches ? panel !== 'board' : !onBoard;
        expand(next); show(next ? 'board' : 'talk');
      }}>{panel === 'board' ? '返回对话' : (plan ? '画布' : '发现') + ' · ' + count}</button>}
    </header>
    <div className="studio-layout">
      <TopicList topics={topics} purpose={purpose} active={id} navigate={navigate} prefix={prefix} />
      <section className="studio-main">
        {topic?.question && <div className="studio-branches"><strong>上次留下的问题</strong>　{topic.question}</div>}
        {topic && plan && <div className="studio-branches ink-actions">
          <select className="select" aria-label="讨论范围" value={branch} disabled={!!busy || unsaved} onChange={e => choose(e.target.value)}>
            <option value="">全局 · 共同前提</option>{topic.branches.map(name => <option key={name} value={name}>分支 · {name}</option>)}
          </select>
          {focus && <button className="quick-chip" onClick={() => setFocus('')}>仅讨论「{topic.ideas.find(i => i.id === focus)?.body.slice(0,14)}」 ×</button>}
          {!focus && <span className="meta">{branch ? '只带本分支和共享决定' : '不发送其他分支的私有谈话'}</span>}
        </div>}
        {error && <div role="alert" className="studio-alert">{error} <button className="btn-text" onClick={() => fail('')}>知道了</button></div>}
        <Talk {...{ topic, topics, purpose, branch, focus, target, busy, message, write, unsaved, sources, attach, send, edit, inspect, cycle, id, base }}
          planId={view.planId ?? topic?.planId} model={model.data} stop={() => controller.current?.abort()} />
      </section>
      {topic && onBoard && <IdeaBoard {...{ topic, topics, branch, edit, inspect, busy, choose, base }} target={view.target}
        discuss={idea => { if (idea.branch && idea.branch !== branch) choose(idea.branch); setFocus(idea.id); show('talk'); document.getElementById('studio-input')?.focus(); }} />}
    </div>
    {settings && topic && <TopicSettings {...{ topic, topics, edit, remove }} onClose={() => configure(false)} />}
  </div>;
}
