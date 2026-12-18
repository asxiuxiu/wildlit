import { StudioHome } from '../studio/StudioHome';
import { Capture } from '../collection/Editor';
import type { Plan, PlanListItem } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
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

interface ProjectProps {
  active: PlanListItem;
  workspace: string;
  list: PlanListItem[];
  onSelect: (id: string) => void;
}

function Project({ active, workspace, list, onSelect }: ProjectProps) {
  const { id, title } = active;
  const [details, showDetails] = useState(false);
  const setView = useUi(state => state.setView);
  const query = useQuery({ queryKey: ['plan', id], queryFn: () => api.getPlan(id), staleTime: 0 });
  const plan = query.data;
  const last = read(`inkframe:desk:${workspace}:${id}`);
  const current = plan?.cards.find(item => item.id === last);
  const drafts = plan?.cards.flatMap(card => {
    const draft = restoreCard(`inkframe:plan-draft:${workspace}:${id}:${card.id}`, card);
    return draft === card ? [] : [draft];
  }) ?? [];
  const open = (cardId?: string) => setView({ kind: 'plan', planId: id, cardId });
  const noteKey = `inkframe:desk:${workspace}:${id}:next`;
  const location = current ? `上次停在「${current.title}」` : plan ? `${plan.cards.length} 张卡片` : '';
  const summary = read(noteKey).trim() || location;
  return <section className="desk-project" aria-label="我的作品">
    <Icon name="folder" />
    <div className="desk-project-info">
      {list.length === 1 ? <h2 title={title}>{title}</h2> :
        <select aria-label="切换作品" title={title} value={id} onChange={e => onSelect(e.target.value)}>
          {list.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>}
      <p className="meta" title={summary}>{drafts.length > 0 && `${drafts.length} 张待保存 · `}{summary}</p>
    </div>
    {query.isError ? <button className="btn" onClick={() => query.refetch()}>作品加载失败，重试</button> :
      !plan ? <span className="meta">正在读取卡片…</span> : <>
        <button className="desk-progress" aria-haspopup="dialog" onClick={() => showDetails(true)}>作品进度</button>
        <button className="btn" onClick={() => open(current?.id)}>{current ? '继续构思' : '打开构思'}<Icon name="right" /></button>
      </>}
    {details && plan && <Modal title="作品进度" onClose={() => showDetails(false)} width={600}>
      <div className="modal-body desk-details">
        <div>
          <h2>{plan.title}</h2>
          <p className="meta">版本 {plan.revision} · {plan.cards.length} 张卡片 · {relativeTime(plan.updatedAt)}保存</p>
          {current && <p>{location}</p>}
        </div>
        <NextStep key={noteKey} storageKey={noteKey} />
        {drafts.length > 0 && <div className="desk-block">
          <h3>待保存的卡片 · {drafts.length}</h3>
          {drafts.map(card => <button key={card.id} className="desk-row" onClick={() => open(card.id)}>
            <span>{card.title || '未命名卡片'}</span><span className="meta">继续编辑</span>
          </button>)}
        </div>}
        {plan.cards.some(card => card.type === 'chapter') && <div className="desk-block">
          <h3>章纲进度</h3>
          <div className="desk-chapters">
            {plan.cards.filter(card => card.type === 'chapter').sort((a, b) => (a.chapter ?? Infinity) - (b.chapter ?? Infinity)).map(card =>
              <button key={card.id} className="desk-chapter" onClick={() => open(card.id)}>
                <span className="meta">{card.chapter ? `第 ${card.chapter} 章` : '未编章号'} · {drafts.some(d => d.id === card.id) ? '有草稿' : card.notes.trim() ? '已写笔记' : '待构思'}</span>
                <span>{card.title}</span>
              </button>)}
          </div>
        </div>}
        <Promises plan={plan} />
      </div>
    </Modal>}
  </section>;
}

function Promises({ plan }: { plan: Plan }) {
  const setView = useUi(state => state.setView);
  const linked = new Set(plan.links.filter(link => link.type === 'pays_off').flatMap(link => [link.from, link.to]));
  const promises = plan.cards.filter(card => card.type === 'promise' && !card.reference);
  if (!promises.length) return null;
  const unresolved = promises.filter(card => !linked.has(card.id));
  const open = (cardId: string) => setView({ kind: 'plan', planId: plan.id, cardId });
  return <section className="panel">
    <div className="panel-head">读者在等什么<span className="meta">{unresolved.length} 条未关联兑现</span></div>
    <div className="desk-block desk-promises">
      {unresolved.map(card => <button key={card.id} className="desk-row" onClick={() => open(card.id)}>
        <span>{card.title}</span><span className="meta">{card.chapter ? `第 ${card.chapter} 章` : '查看卡片'}</span>
      </button>)}
      <p className="meta">已有 {promises.length - unresolved.length} 条关联了「兑现」。关联只代表你的安排。</p>
    </div>
  </section>;
}

export function HomePage() {
  const workspace = useWorkspaceStatus();
  const dir = workspace.data?.dataDir;
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.listPlans, staleTime: 0 });
  const setView = useUi(state => state.setView);
  const [choice, choose] = useState('');
  const list = plans.data ?? [];
  const key = `inkframe:desk:${dir}`;
  const active = list.find(plan => plan.id === (choice || read(key))) ?? list[0];
  const shortcuts = <div className="desk-shortcuts">
    <span>
      <Icon name="newChat" />
      <Capture className="desk-capture" label="记一笔" />
    </span>
    <button type="button" data-testid="import-book" onClick={() => setView({ kind: 'import' })}><Icon name="import" />导入 TXT</button>
    <button type="button" onClick={() => setView({ kind: 'plan' })}><Icon name="library" />新建作品</button>
  </div>;
  return <div className="page desk" data-testid="home">
    <div className="desk-content">
      {dir ? <StudioHome key={dir} workspace={dir}>{shortcuts}</StudioHome> : <>
        {workspace.isError ? <button className="btn" onClick={() => void workspace.refetch()}>工作区读取失败，重试</button> :
          <div className="skeleton" aria-label="正在读取工作区" />}
        {shortcuts}
      </>}
      {plans.isError && <button className="btn" onClick={() => void plans.refetch()}>作品读取失败，重试</button>}
      {active && dir && <Project active={active} workspace={dir} list={list} onSelect={id => {
        choose(id);
        try { localStorage.setItem(key, id); } catch { /* 当前会话仍可切换 */ }
      }} />}
    </div>
  </div>;
}
