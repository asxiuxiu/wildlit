import { StudioHome } from '../studio/StudioHome';
import { Capture } from '../collection/Editor';
import { RecentThoughts } from '../collection/Collection';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { viewOf } from '../records/RecordsPage';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { Mochi } from '../workbench/Mochi';
import { restoreCard } from './cardDraft';
import '../styles/home.css';

function read(key: string) {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}

function NextStep({ storageKey }: { storageKey: string }) {
  const [note, setNote] = useState(() => read(storageKey));
  const [failed, setFailed] = useState(false);
  return <label className="form-field desk-note">
    <span>下次从这里开始 · {failed ? '暂存失败，请先复制内容' : '仅存本机，不发给 AI'}</span>
    <textarea className="textarea" rows={2} maxLength={300} placeholder="给自己留一句话，比如「想清楚他为什么不肯开门」" value={note}
      onChange={event => {
        const value = event.target.value;
        setNote(value);
        try { localStorage.setItem(storageKey, value); setFailed(false); } catch { setFailed(true); }
      }} />
  </label>;
}

function Project({ id, workspace }: { id: string; workspace: string }) {
  const setView = useUi(state => state.setView);
  const query = useQuery({ queryKey: ['plan', id], queryFn: () => api.getPlan(id), staleTime: 0 });
  if (query.isError) return <button className="btn" onClick={() => query.refetch()}>作品加载失败，重试</button>;
  const plan = query.data;
  if (!plan) return <p className="meta">正在读取卡片…</p>;
  const last = read(`inkframe:desk:${workspace}:${id}`);
  const current = plan.cards.find(item => item.id === last);
  const drafts = plan.cards.flatMap(card => {
    const draft = restoreCard(`inkframe:plan-draft:${workspace}:${id}:${card.id}`, card);
    return draft === card ? [] : [draft];
  });
  const open = (cardId?: string) => setView({ kind: 'plan', planId: id, cardId });
  return <>
    <div className="desk-project">
      <div>
        <h2>{plan.title}</h2>
        <p className="meta">版本 {plan.revision} · {plan.cards.length} 张卡片 · {relativeTime(plan.updatedAt)}保存</p>
      </div>
      <button className="btn btn-primary" onClick={() => open(current?.id)}>{current ? '继续构思' : '打开构思'}<Icon name="right" /></button>
    </div>
    {current && <p className="desk-current">上次停在「{current.title}」</p>}
    <NextStep storageKey={`inkframe:desk:${workspace}:${id}:next`} />
    {drafts.length > 0 && <div className="desk-block">
      <h3>待保存的卡片 · {drafts.length}</h3>
      {drafts.map(card => <button key={card.id} className="desk-row" onClick={() => open(card.id)}>
        <span>{card.title || '未命名卡片'}</span><span className="meta">继续编辑</span>
      </button>)}
    </div>}
    <div className="desk-block">
      <h3>章纲进度</h3>
      <div className="desk-chapters">
        {plan.cards.filter(card => card.type === 'chapter').sort((a, b) => (a.chapter ?? Infinity) - (b.chapter ?? Infinity)).map(card =>
          <button key={card.id} className="desk-chapter" onClick={() => open(card.id)}>
            <span className="meta">{card.chapter ? `第 ${card.chapter} 章` : '未编章号'} · {drafts.some(d => d.id === card.id) ? '有草稿' : card.notes.trim() ? '已写笔记' : '待构思'}</span>
            <span>{card.title}</span>
          </button>)}
        {!plan.cards.some(card => card.type === 'chapter') && <p className="meta">进入构思，添加「章纲」卡片就能在这里按章继续。</p>}
      </div>
    </div>
  </>;
}

function Promises({ id }: { id: string }) {
  const plan = useQuery({ queryKey: ['plan', id], queryFn: () => api.getPlan(id) }).data;
  const setView = useUi(state => state.setView);
  if (!plan) return null;
  const linked = new Set(plan.links.filter(link => link.type === 'pays_off').flatMap(link => [link.from, link.to]));
  const promises = plan.cards.filter(card => card.type === 'promise' && !card.reference);
  const unresolved = promises.filter(card => !linked.has(card.id));
  const open = (cardId: string) => setView({ kind: 'plan', planId: id, cardId });
  return <section className="panel">
    <div className="panel-head">读者在等什么<span className="meta">{unresolved.length} 条未关联兑现</span></div>
    <div className="desk-block desk-promises">
      {unresolved.map(card => <button key={card.id} className="desk-row" onClick={() => open(card.id)}>
        <span>{card.title}</span><span className="meta">{card.chapter ? `第 ${card.chapter} 章` : '查看卡片'}</span>
      </button>)}
      <p className="meta">{promises.length ? `已有 ${promises.length - unresolved.length} 条关联了「兑现」。关联只代表你的安排。` : '在构思中点「记录伏笔」。用「兑现」关联回应它的章节，这里就会收起它。'}</p>
    </div>
  </section>;
}

export function HomePage() {
  const workspace = useWorkspaceStatus();
  const dir = workspace.data?.dataDir;
  const records = useQuery({ queryKey: ['records'], queryFn: api.records, staleTime: 0 });
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.listPlans, staleTime: 0 });
  const setView = useUi(state => state.setView);
  const [choice, choose] = useState('');
  const list = plans.data ?? [];
  const key = `inkframe:desk:${dir}`;
  const active = list.find(plan => plan.id === (choice || read(key))) ?? list[0];
  const pending = records.data?.recovery ?? [];
  const recent = (records.data?.recent ?? []).filter(item => item.kind !== 'topic' && item.kind !== 'story' && item.kind !== 'reflection' && item.kind !== 'plan' && !pending.some(point =>
    (point.runId && point.runId === item.runId)));
  return <div className="page desk" data-testid="home">
    <div className="page-heading">
      <div><h1>创作首页</h1><p>{active ? '从上次停下的卡片继续，或回到积累和阅读。' : '先记下自己的故事，或从一本参考书找灵感。'}</p></div>
      <Capture className="btn" label="记一笔" />
      <button className="btn" data-testid="import-book" onClick={() => setView({ kind: 'import' })}><Icon name="import" />导入 TXT</button>
      <button className="btn btn-primary" onClick={() => setView({ kind: 'plan' })}>新建作品</button>
    </div>
    {dir && <StudioHome workspace={dir} />}
    <div className="desk-grid">
      <section className="panel">
        <div className="panel-head">我的作品
          {active && <select className="select" aria-label="切换作品" value={active.id} onChange={e => {
            choose(e.target.value);
            try { localStorage.setItem(key, e.target.value); } catch { /* 当前会话仍可切换 */ }
          }}>{list.map(plan => <option key={plan.id} value={plan.id}>{plan.title}</option>)}</select>}
        </div>
        {workspace.isError || plans.isError ? <div className="empty"><button className="btn" onClick={() => { void plans.refetch(); void workspace.refetch(); }}>读取失败，重试</button></div>
          : plans.isLoading || !dir ? <p className="desk-block">正在载入作品…</p> : active ? <Project key={active.id} id={active.id} workspace={dir} />
          : <div className="empty desk-start"><Mochi compact /><h2>你想让读者记住哪一幕？</h2>
            <p>从一句话开始。用空白画布自由构思，或用三章模板整理开篇。</p>
            <button className="btn btn-primary" onClick={() => setView({ kind:'studio',purpose:'plan',back:{ kind:'home' } })}>写下第一个想法</button>
            <p className="meta">构思无需模型。你随时可以自己检查人物动机、伏笔和因果。</p>
          </div>}
      </section>
      <aside className="desk-side">
        <RecentThoughts />
        {active && dir && <Promises id={active.id} />}
        <section className="panel">
        <div className="panel-head">接着上次<button className="btn-text" onClick={() => setView({ kind: 'records' })}>全部记录</button></div>
        {records.isError ? <button className="btn" onClick={() => records.refetch()}>记录加载失败，重试</button> : records.data &&
          (pending.length || recent.length ? [...pending, ...recent.slice(0, 6)].map(item =>
            <button className="desk-row" key={item.kind + item.id} onClick={() => setView(viewOf(item))}>
              <span>{item.title}</span><span className="meta">{item.detail} · {relativeTime(item.at)}</span>
            </button>) : <div className="empty"><h2>从一段让你在意的文字开始</h2><p>选中原文记下想法，或从人物、处境和写法入手拆书。</p>
            <button className="btn" onClick={() => setView({ kind: 'library' })}>去书库</button></div>)}
        </section>
      </aside>
    </div>
  </div>;
}
