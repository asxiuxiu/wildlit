import { modifier } from '../lib/shortcut';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PLAN_CARD_TYPES, PLAN_RELATIONS, type Plan, type PlanCard, type PlanContent, type PlanLink, type PlanReference, type SemanticGraph } from '@inkframe/shared';
import { CardCheck } from './CardCheck';
import { GraphCanvas } from '../graph/canvas/GraphCanvas';
import { errorText } from '../graph/edit';
import { useGraphUi } from '../graph/state';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useCardDraft } from './cardDraft';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';

function newCard(type: PlanCard['type'], title: string, chapter: number | null = null): PlanCard {
  return { id: crypto.randomUUID(), type, title, chapter, notes: '' };
}

function referenceCard(reference: PlanReference): PlanCard {
  return { ...newCard('promise', reference.title), reference };
}

function initialPlan(title: string, template: boolean, reference?: PlanReference): PlanContent {
  const story = newCard('story', '一句话故事');
  const chapters = template ? ['建立处境与承诺', '升级压力', '兑现与新问题'].map((label, index) => newCard('chapter', label, index + 1)) : [];
  return {
    title, cards: [story, ...chapters, ...(reference ? [referenceCard(reference)] : [])],
    links: chapters.map((chapter, index) => ({ id: crypto.randomUUID(), from: index ? chapters[index - 1]!.id : story.id, to: chapter.id, type: index ? 'follows' : 'contains', note: '' })),
  };
}

function toGraph(plan: Plan): SemanticGraph {
  return {
    nodes: plan.cards.map((card) => ({
      id: card.id, runId: plan.id, type: card.type, typeLabel: PLAN_CARD_TYPES[card.type], title: card.title,
      summary: card.notes, typeQuestion: null, attrs: {}, origin: 'user', review: 'draft', validity: 'fresh', incomplete: false,
      chapterOrdinal: card.chapter, firstBlockId: null, createdAt: plan.updatedAt, updatedAt: plan.updatedAt, createdBy: null,
      staleChildren: [], reviewedByUser: false, conclusionCount: 0, primaryConclusion: null, messageCount: 0,
    })),
    edges: plan.links.map((edge) => ({ id: edge.id, runId: plan.id, from: edge.from, to: edge.to, type: edge.type, typeLabel: PLAN_RELATIONS[edge.type], note: edge.note, origin: 'user', review: 'confirmed', createdAt: plan.updatedAt })),
    evidence: {},
  };
}

export function PlanPage({ planId, cardId, reference }: { planId?: string; cardId?: string; reference?: PlanReference }) {
  const setView = useUi((state) => state.setView);
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.listPlans, enabled: !planId });
  const plan = useQuery({ queryKey: ['plan', planId], queryFn: () => api.getPlan(planId!), enabled: !!planId });
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  async function create(): Promise<void> {
    setCreating(true);
    setError('');
    try {
      const created = await api.createPlan(initialPlan(title.trim(), template, reference));
      await queryClient.invalidateQueries({ queryKey: ['plans'] });
      setView({ kind: 'plan', planId: created.id });
    } catch (failure) { setError(errorText(failure)); }
    finally { setCreating(false); }
  }

  if (planId) {
    if (plan.isError) return <div className="page"><p role="alert">{errorText(plan.error)}</p><button className="btn" type="button" onClick={() => setView({ kind: 'plan', reference })}>返回构思列表</button></div>;
    return plan.data ? <PlanEditor plan={plan.data} cardId={cardId} reference={reference} /> : <div className="page" aria-busy="true">正在载入构思…</div>;
  }

  return <div className="page plan-list">
    <div className="page-heading"><div><h1>构思</h1><p>把学到的写法用到自己的大纲、章纲和场景。</p></div></div>
    {reference ? <p className="hint-bar">选择一份构思，加入来自拆书的卡片「{reference.title}」。</p> : null}
    <form className="panel plan-create" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <label className="form-field"><span>作品名</span><input className="input" value={title} placeholder="给新故事起个暂定名" maxLength={100} onChange={(event) => setTitle(event.target.value)} required /></label>
      <label className="choice"><input type="checkbox" checked={template} onChange={(event) => setTemplate(event.target.checked)} />使用黄金三章构思模板</label>
      <button type="submit" className="btn btn-primary" disabled={creating || !title.trim()}>{creating ? '正在创建…' : '新建构思'}</button>
    </form>
    {error || plans.isError ? <p role="alert">{error || errorText(plans.error)}</p> : null}
    {plans.data?.map((item) => <button key={item.id} type="button" className="plan-list-row" onClick={() => setView({ kind: 'plan', planId: item.id, reference })}><b>{item.title}</b><span className="meta">版本 {item.revision}</span></button>)}
  </div>;
}

function PlanEditor({ plan, cardId, reference }: { plan: Plan; cardId?: string; reference?: PlanReference }) {
  const setView = useUi((state) => state.setView);
  const workspace = useWorkspaceStatus();
  const [selection, select] = useState<string | null>(plan.cards.find(item => item.id === cardId)?.id ?? plan.cards[0]?.id ?? null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showVersion, setShowVersion] = useState<number | null>(null);
  const version = useQuery({ queryKey: ['plan-history', plan.id, showVersion], queryFn: () => api.getPlan(plan.id, showVersion!), enabled: showVersion !== null });
  const viewing = showVersion !== null;
  const active = viewing ? version.data : plan;
  const graph = useMemo(() => active ? toGraph(active) : undefined, [active]);
  const card = active?.cards.find((item) => item.id === selection);


  useEffect(() => {
    if (!workspace.data || viewing || !card) return;
    try {
      const prefix = `inkframe:desk:${workspace.data.dataDir}`;
      localStorage.setItem(prefix, plan.id);
      localStorage.setItem(`${prefix}:${plan.id}`, card.id);
    } catch { /* 不影响工作区数据库 */ }
  }, [workspace.data, viewing, plan.id, card?.id]);

  async function save(content: PlanContent): Promise<boolean> {
    setBusy(true);
    setError('');
    try {
      const result = await api.savePlan(plan.id, plan.revision, content);
      queryClient.setQueryData(['plan', plan.id], result);
      void queryClient.invalidateQueries({ queryKey: ['plans'] });
      return true;
    } catch (failure) { setError(errorText(failure)); return false; }
    finally { setBusy(false); }
  }

  async function add(item: PlanCard): Promise<void> {
    if (await save({ ...plan, cards: [...plan.cards, item] })) select(item.id);
  }

  return <div className="page plan-page" data-testid="plan-page">
    <div className="page-heading"><div><h1 title={plan.title}>{plan.title}</h1><p>本地构思 · 版本 {plan.revision}</p></div><div className="row-actions">
      <button type="button" className="btn" onClick={() => setView({ kind: 'plan' })}>全部构思</button>
      <label className="plan-history"><span className="meta">版本</span><select className="select" aria-label="回看版本" value={showVersion ?? ''} onChange={(event) => setShowVersion(event.target.value ? Number(event.target.value) : null)}><option value="">当前版</option>{Array.from({ length: Math.min(plan.revision - 1, 100) }, (_, index) => plan.revision - index - 1).map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
      {version.data && viewing ? <button type="button" className="btn" disabled={busy} onClick={async () => { if (await save(version.data!)) setShowVersion(null); }}>设为新版本</button> : null}
      {reference && !viewing && !plan.cards.some((item) => item.reference?.nodeId === reference.nodeId) ? <button type="button" className="btn" disabled={busy} onClick={() => void add(referenceCard(reference))}>加入引用</button> : null}
      {!viewing && <button type="button" className="btn" disabled={busy} onClick={() => void add(newCard('promise', '新的期待', card?.chapter ?? null))}>记录伏笔</button>}
      {!viewing ? <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void add(newCard('scene', '新场景'))}>添加卡片</button> : null}
    </div></div>
    {error || version.isError ? <p role="alert" className="hint-bar">{error || errorText(version.error)}</p> : null}
    <div className="plan-workbench">
      <div className="plan-canvas">
        {graph && graph.nodes.length > 0 ? <GraphCanvas planning key={viewing ? `revision-${showVersion}` : plan.id} runId={`plan-${plan.id}${viewing ? `-${showVersion}` : ''}`} graph={graph} fullGraph={graph} selection={selection} onSelect={select} onOpen={select} inflight={[]} handoff={{}} live={false} initialViewport={null} /> : <div className="graph-state"><p>{active ? '添加第一张卡片开始构思。' : '正在载入版本…'}</p></div>}
      </div>
      <aside className="plan-detail" aria-label="构思卡片">
        <label className="form-field"><span>卡片</span><select aria-label="构思卡片" className="select" value={card?.id ?? ''} onChange={(event) => select(event.target.value || null)}><option value="">选择卡片</option>{active?.cards.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        {workspace.isError && <p role="alert">无法读取工作区。<button type="button" className="btn-text" onClick={() => workspace.refetch()}>重试</button></p>}
        {card && workspace.data ? <PlanCardEditor workspace={workspace.data.dataDir} key={`${card.id}-${active!.revision}-${showVersion ?? ''}`} card={card} plan={active!} readonly={viewing} busy={busy} onSave={save} /> : null}
      </aside>
    </div>
  </div>;
}

function PlanCardEditor({ workspace, card, plan, readonly, busy, onSave: saveVersion }: { workspace: string; card: PlanCard; plan: Plan; readonly: boolean; busy: boolean; onSave: (content: PlanContent) => Promise<boolean> }) {
  const { draft, setDraft, dirty, failed, clear } = useCardDraft(workspace, plan.id, card, readonly);
  async function onSave(content: PlanContent) {
    if (busy || readonly) return;
    if (await saveVersion(content)) {
      clear();
      useUi.getState().showToast({ message: `构思已保存 · 版本 ${plan.revision + 1}` });
    }
  }
  const [target, setTarget] = useState('');
  const [type, setType] = useState<PlanLink['type']>(card.type === 'promise' ? 'pays_off' : 'follows');
  const [note, setNote] = useState('');
  const replace = { ...plan, cards: plan.cards.map((item) => item.id === card.id ? draft : item) };
  const checkRef = useRef<HTMLDetailsElement>(null);
  const links = plan.links.filter((link) => link.from === card.id || link.to === card.id);

  return <>
    <form className="plan-form" onSubmit={(event) => { event.preventDefault(); if (dirty && draft.title.trim()) void onSave(replace); }}
      onKeyDown={event => {
        if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }
      }}>
      <label className="form-field"><span>标题</span><input className="input" value={draft.title} readOnly={readonly || busy} maxLength={100} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
      <div className="plan-fields">
        <label className="form-field"><span>类型</span><select className="select" value={draft.type} disabled={readonly || busy} onChange={(event) => setDraft({ ...draft, type: event.target.value as PlanCard['type'] })}>{Object.entries(PLAN_CARD_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="form-field"><span>归属章节</span><input type="number" className="input" min={1} max={10000} value={draft.chapter ?? ''} readOnly={readonly || busy} onChange={(event) => setDraft({ ...draft, chapter: event.target.value ? Number(event.target.value) : null })} /></label>
      </div>
      <div className="plan-note-head"><label htmlFor="plan-note">构思笔记</label>
        {!readonly && <button type="button" className="btn-text" onClick={() => {
          const check = checkRef.current;
          if (check) { check.open = true; check.scrollIntoView({ block: 'nearest' }); check.querySelector('summary')?.focus(); }
        }}>构思自查 ↓</button>}
      </div>
      <textarea id="plan-note" className="textarea" value={draft.notes} readOnly={readonly || busy} rows={4} maxLength={8000} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder={draft.type === 'promise' ? '想让读者记住什么？打算何时回应？' : '先写下自己的想法，哪怕只有一个画面。'} />
      {card.reference ? <button type="button" className="btn-text" onClick={() => { const ref = card.reference!; useGraphUi.setState({ selection: ref.nodeId }); useUi.getState().setView({ kind: 'analysis', bookId: ref.bookId, runId: ref.runId }); useUi.getState().revealInspector(); }}>回到拆书卡片 · {card.reference.title}</button> : null}
      {!readonly && <>
        <div className="plan-save-state meta">
          <span role="status">{failed ? '暂存失败，请先保存卡片' : dirty ? '草稿已暂存本机，尚未生成版本' : '已保存到当前版本'}</span>
          <span>{draft.notes.length} / 8000</span>
        </div>
        <button type="submit" className="btn btn-primary" title={`保存卡片（${modifier}+S）`} disabled={busy || !dirty || !draft.title.trim()}>{busy ? '保存中…' : '保存卡片'}</button>
      </>}
    </form>
    {!readonly && <CardCheck checkRef={checkRef} card={card} revision={plan.revision} planId={plan.id} disabled={dirty || busy} />}
    <section className="plan-relations"><h2>关系</h2>
      {links.map((link) => <div key={link.id} className="plan-link"><span>{link.from === card.id ? '→' : '←'} {PLAN_RELATIONS[link.type]} · {plan.cards.find((item) => item.id === (link.from === card.id ? link.to : link.from))?.title}</span>{!readonly ? <button type="button" className="btn-text" disabled={busy} onClick={() => void onSave({ ...replace, links: plan.links.filter((item) => item.id !== link.id) })}>移除</button> : null}</div>)}
      {!readonly && plan.cards.length > 1 ? <form className="plan-form" onSubmit={(event) => {
        event.preventDefault();
        void onSave({ ...replace, links: [...plan.links, { id: crypto.randomUUID(), from: card.id, to: target, type, note }] });
      }}><div className="plan-fields"><select className="select" aria-label="关系类型" value={type} onChange={(event) => setType(event.target.value as PlanLink['type'])}>{Object.entries(PLAN_RELATIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><select className="select" aria-label="关系终点" value={target} onChange={(event) => setTarget(event.target.value)} required><option value="">选择终点</option>{plan.cards.filter((item) => item.id !== card.id).map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select></div>
        <input className="input" aria-label="关系说明" placeholder="为什么这样衔接" value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
        <button type="submit" className="btn" disabled={busy || !target || links.some((item) => item.from === card.id && item.to === target && item.type === type)}>连接</button>
      </form> : null}
    </section>
  </>;
}
