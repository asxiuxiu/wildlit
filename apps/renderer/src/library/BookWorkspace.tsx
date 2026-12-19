import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { emptyFilters, type UndoToken } from '@inkframe/shared';
import { back } from '../reader/jump';
import { StartRunDialog } from '../analysis/StartRunDialog';
import { useBook, useBookRuns } from '../graph/data';
import { RUN_STATUS_LABEL, selectionPreview, shortDateTime } from '../graph/labels';
import { viewScroll } from '../graph/scroll';
import { useGraphUi, type InspectorTab } from '../graph/state';
import { api } from '../lib/api';
import { useUi, type View } from '../store';
import { Icon } from '../workbench/Icon';
import { RecentRuns } from './RecentRuns';
import '../styles/book-workspace.css';

type BookView = Extract<View, { kind: 'book' }>;
const sections = { overview: '概览', reader: '阅读', runs: '分析', terms: '语料', notes: '相关积累', discussions: '讨论' } as const;
type Section = keyof typeof sections;
type Saved = { token: UndoToken; tab: InspectorTab; evidenceIndex: number };
const saved = new Map<string, Saved>();
const scrolls = new Map<string, number>();
const searches = new Map<string, string>();

function captureGraph(bookId: string, runId: string) {
  const state = useGraphUi.getState();
  const { selection, canvas, view, filters, evidenceIndex, inspectorTab } = state;
  saved.set(bookId, { tab: inspectorTab, evidenceIndex, token: {
    bookId, runId, selection, view, filters, chapterOrdinal: useUi.getState().currentChapter ?? 1,
    scrollTop: Math.max(0, viewScroll.current), focus: { kind: 'graph-node', id: selection ?? '' },
    canvas: { zoom: canvas.zoom, pan: { x: canvas.x, y: canvas.y } },
  } });
}

function openRun(bookId: string, runId: string, nodeId?: string, tab: InspectorTab = 'detail') {
  const snapshot = saved.get(bookId);
  const resume = !nodeId && snapshot?.token.runId === runId ? snapshot : undefined;
  const token = resume?.token;
  useGraphUi.setState({
    selection: nodeId ?? token?.selection ?? null, view: token?.view ?? (nodeId ? '2' : useGraphUi.getState().view),
    filters: token?.filters ?? emptyFilters(), inspectorTab: resume?.tab ?? tab,
    evidenceIndex: resume?.evidenceIndex ?? 0, restore: token ?? null,
  });
  const previous = useUi.getState().view;
  useUi.getState().setView({ kind: 'analysis', bookId, runId, ...(previous.kind === 'book' ? { returnTo:previous } : {}) });
  if (nodeId) useUi.getState().revealInspector();
}

export function BookNavigation() {
  const view = useUi(state => state.view);
  if (view.kind === 'method' && view.returnTo) return <button className="btn-text" onClick={() => useUi.getState().setView(view.returnTo!)}>返回讨论</button>;
  if (view.kind !== 'book' && view.kind !== 'analysis' && view.kind !== 'reader' && view.kind !== 'outline') return null;
  return <BookTabs view={view} />;
}

function BookTabs({ view }: { view: Extract<View, { kind: 'book' | 'analysis' | 'reader' | 'outline' }> }) {
  const { bookId } = view;
  const setView = useUi(state => state.setView);
  const runs = useBookRuns(bookId);
  const active = view.kind === 'book' ? view.section : view.kind === 'reader' ? 'reader' : 'runs';
  const current = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  function go(section: Section) {
    if (view.kind === 'analysis') {
      const id = view.runId ?? runs.data?.[0]?.id;
      if (id) captureGraph(bookId, id);
    }
    if (section === 'reader') return setView({ kind: 'reader', bookId });
    if (section === 'runs') {
      if (view.kind === 'reader' && back()) return;
      const chapter = useUi.getState().currentChapter;
      if (view.kind === 'reader' && chapter) return setView({ kind: 'book', section, bookId, chapter });
      const id = saved.get(bookId)?.token.runId;
      if (view.kind === 'book' && view.section !== 'runs' && id && runs.data?.some(r => r.id === id)) return openRun(bookId, id);
    }
    setView({ kind: 'book', section, bookId });
  }
  return <nav className="book-tabs" aria-label="书内导航">
    {'returnTo' in view && view.returnTo && <button type="button" onClick={() => setView(view.returnTo!)}>‹ 返回{view.returnTo.kind === 'studio' ? '讨论' : view.returnTo.kind === 'book' ? sections[view.returnTo.section] : '上一步'}</button>}
    {(Object.keys(sections) as Section[]).map(key => <button type="button" key={key} ref={key === active ? current : null}
      aria-current={key === active ? 'page' : undefined} data-testid={'book-tab-' + key}
      onClick={() => go(key)}>{sections[key]}</button>)}
  </nav>;
}

export function BookPage({ view }: { view: BookView }) {
  const { bookId, section, chapter } = view;
  const book = useBook(bookId);
  const setView = useUi(s => s.setView);
  const index = useQuery({ queryKey: ['book-index', bookId], queryFn: () => api.bookIndex(bookId), staleTime: 0 });
  const runs = useBookRuns(bookId);
  const lenses = useQuery({ queryKey: ['lens-list'], queryFn: api.listLens });
  const key = bookId + ':' + section + ':' + (chapter ?? '');
  const scroll = useRef<HTMLDivElement>(null);
  const [q, search] = useState(() => searches.get(key) ?? '');
  const [category, select] = useState(() => searches.get(key + ':category') ?? '');
  const [starting, start] = useState(false);
  const loading = index.isLoading || runs.isLoading;
  const data = index.data;
  const sorted = [...(runs.data ?? [])].sort((a,b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
  const matching = sorted.filter(item => !chapter || (item.scope.chapterFrom <= chapter && item.scope.chapterTo >= chapter));
  const term = q.trim().toLowerCase();
  const terms = data?.terms.filter(item => (!category || item.category === category)
    && [item.term, item.context, item.usage, item.quote].some(value => value?.toLowerCase().includes(term))) ?? [];
  useLayoutEffect(() => {
    if (!loading && scroll.current) scroll.current.scrollTop = scrolls.get(key) ?? 0;
  }, [key, loading]);
  const choose = (next: BookView['section']) => setView({ kind: 'book', bookId, section: next });
  const create = <button type="button" className="btn btn-primary" onClick={() => start(true)}>新建分析</button>;
  if (index.isError || runs.isError) return <div className="empty" role="alert">未能读取这本书的记录。
    <button type="button" className="btn" onClick={() => { void index.refetch(); void runs.refetch(); }}>重试</button>
    <button type="button" className="btn-text" onClick={() => setView({ kind: 'library' })}>返回书库</button></div>;
  if (!data || loading) return <div className="skeleton" aria-label="读取书中记录" style={{ height: 120 }} />;
  return <div className="page book-workspace" data-testid="book-workspace" ref={scroll} onScroll={e => scrolls.set(key, e.currentTarget.scrollTop)}>
    <div className="page-heading"><div>
      <h1>{section === 'overview' ? book?.title : sections[section]}</h1>
      <p>{section === 'overview' ? (book?.chapterCount ?? 0) + ' 章 · ' + (book?.readPosition ? '读到第 ' + book.readPosition.chapterOrdinal + ' 章' : '尚未开始阅读')
        : chapter ? '涉及第 ' + chapter + ' 章的分析' : book?.title}</p>
    </div><div className="ink-actions">
      {section === 'overview' && <button className="btn" type="button" onClick={() => setView({ kind: 'reader', bookId })}>{book?.readPosition ? '继续阅读' : '开始阅读'}</button>}
      {chapter && <button type="button" className="btn" onClick={() => choose('runs')}>查看全书</button>}
      {section !== 'notes' && section !== 'discussions' && create}
    </div></div>
    {section === 'overview' && <>
      <div className="panel book-summary">
        <h2>最近分析</h2><RecentRuns bookId={bookId} />
        <button className="btn-text" type="button" onClick={() => choose('runs')}>全部分析 · {sorted.length}</button>
      </div>
      <div className="panel book-summary">
        <h2>从这本书留下的内容</h2>
        {(['terms', 'notes', 'discussions'] as const).map(k => <button key={k} type="button" className="book-index-item book-index-link" onClick={() => choose(k)}>
          <Icon name={k === 'terms' ? 'library' : k === 'notes' ? 'bookmark' : 'chat'} />
          <b>{sections[k]} · {data[k].length}</b>
          <span className="meta">{k === 'terms' ? data.terms.slice(0, 4).map(t => t.term).join('、') : data[k][0]?.title}</span>
          <Icon name="right" />
        </button>)}
      </div>
    </>}
    {section === 'runs' && <section className="panel book-summary">
      {!matching.length && <p>{chapter ? '本章还没有分析。可以查看全书，或从这一章开始。' : '这本书还没有分析。'}</p>}
      {matching.map(r => <button type="button" className="book-index-item" key={r.id} onClick={() => openRun(bookId, r.id)}>
        <b>{r.question || lenses.data?.find(l => l.id === r.lensId)?.name || '拆书分析'}</b>
        {r.scope.selection && <span className="book-index-quote">{selectionPreview(r.scope.selection)}</span>}
        <span className="meta">第 {r.scope.chapterFrom}–{r.scope.chapterTo} 章 · {RUN_STATUS_LABEL[r.status]} · {shortDateTime(r.startedAt)}</span>
      </button>)}
    </section>}
    {section === 'terms' && <section className="panel book-summary">
      <div className="ink-search">
        <input type="search" className="input" aria-label="搜索全书语料" placeholder="搜词语、场合、写法或原句" value={q} onChange={e => { search(e.target.value); searches.set(key, e.target.value); }} />
        <select className="select" aria-label="全书语料类别" value={category} onChange={e => { select(e.target.value); searches.set(key + ':category', e.target.value); }}>
          <option value="">全部类别</option>{[...new Set(data.terms.map(t => t.category).filter(Boolean))].map(c => <option key={c}>{c}</option>)}
        </select>
      </div>
      {!terms.length && <p>{data.terms.length ? '没有符合条件的语料，请调整搜索词或类别。' : '用「时代感与语料」分析一章后，可以在这里跨章节查找用例。'}</p>}
      {terms.map(item => <button type="button" key={item.nodeId} className="book-index-item" onClick={() => openRun(bookId, item.runId, item.nodeId)}>
        <b>{item.term} <span className="meta">{item.category} · {item.chapter ? '第 ' + item.chapter + ' 章' : '待定位'}</span></b>
        {item.quote && <span className="book-index-quote">{item.quote}</span>}<span>{item.context}</span><span className="meta">{item.usage}</span>
      </button>)}
    </section>}
    {section === 'notes' && <section className="panel book-summary">
      {!data.notes.length && <p>还没有关联这本书的积累。选取一段原文或一张卡片就能记下想法。</p>}
      {data.notes.map(item => <button type="button" key={item.id} className="book-index-item" onClick={() => setView(item.topic ? { kind:'studio',purpose:'collect',id:item.id,back:view } : { kind: 'collection', id: item.id, back: view })}>
        <b>{item.title}</b><span className="meta">{shortDateTime(item.updatedAt)}</span>
      </button>)}
    </section>}
    {section === 'discussions' && <section className="panel book-summary">
      {!data.discussions.length && <p>还没有讨论。打开拆书卡片，和 AI 聊聊你的读法。</p>}
      {data.discussions.map(item => <button type="button" key={item.nodeId} className="book-index-item" onClick={() => openRun(bookId, item.runId, item.nodeId, 'discuss')}>
        <b>{item.title}</b><span className="meta">{item.messages} 条消息 · {shortDateTime(item.at)}</span>
      </button>)}
    </section>}
    {starting && <StartRunDialog bookId={bookId} {...(chapter ? { defaultFrom: chapter, defaultTo: chapter } : section === 'terms' ? { defaultLens: 'atmosphere:2' } : {})} onCancel={() => start(false)} onStarted={id => openRun(bookId, id)} />}
  </div>;
}
