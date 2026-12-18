import { Capture } from '../collection/Editor';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import type { MethodDetail, MethodLink, MethodSourceKind } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api, ApiError } from '../lib/api';
import { useGraphUi } from '../graph/state';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { DraftCard } from './MethodEditor';
import { invalidateMethods, openMethodEditor, useMethod, useMethodDrafts, useMethods, type MethodFilter } from './data';

const SOURCE_LABELS: Record<MethodSourceKind, string> = { conclusion: '用户结论', thread: '讨论整理', review: '历史摘录', manual: '直接新建' };

const useMethodFilter = create<{ text: string; filter: MethodFilter; set: (patch: MethodFilter) => void }>((set) => ({
  text: '',
  filter: {},
  set: (patch) => set((state) => ({ filter: { ...state.filter, ...patch } })),
}));

const errorText = (error: unknown): string => (error instanceof ApiError ? error.message : '操作失败，请重试');

/** 左侧：搜索、来源、关联书籍 */
export function MethodFilters() {
  const filter = useMethodFilter((state) => state.filter);
  const setFilter = useMethodFilter((state) => state.set);
  const setView = useUi((state) => state.setView);
  const all = useMethods();
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks, staleTime: 30_000 });
  const text = useMethodFilter((state) => state.text);
  useEffect(() => {
    if (text.trim() === (filter.q ?? '')) return;
    const timer = window.setTimeout(() => setFilter({ q: text.trim() }), 200);
    return () => window.clearTimeout(timer);
  }, [text, filter.q, setFilter]);
  const counts = (all.data ?? []).reduce<Record<string, number>>((sum, method) => ({ ...sum, [method.source.kind]: (sum[method.source.kind] ?? 0) + 1 }), {});
  const choose = (patch: MethodFilter): void => { setFilter(patch); setView({ kind: 'method' }); };
  return (
    <div className="sidebar method-filters" data-testid="method-filters">
      <div className="panel-head"><span>方法筛选</span></div>
      <div className="method-sidebar-scroll">
        <label className="form-field">
          <span>搜索方法</span>
          <input className="input" value={text} placeholder="名称、主张或条件" onChange={(event) => useMethodFilter.setState({ text: event.target.value })} data-testid="method-search" />
        </label>
        <section className="method-block">
          <h3>来源</h3>
          <div className="filter-options" role="radiogroup" aria-label="按来源筛选">
            <button type="button" className="filter-option" aria-pressed={!filter.sourceKind} onClick={() => choose({ sourceKind: '' })}>全部<span className="meta mono">{all.data?.length ?? 0}</span></button>
            {(Object.keys(SOURCE_LABELS) as MethodSourceKind[]).map((kind) => (
              <button key={kind} type="button" className="filter-option" aria-pressed={filter.sourceKind === kind} onClick={() => choose({ sourceKind: kind })}>{SOURCE_LABELS[kind]}<span className="meta mono">{counts[kind] ?? 0}</span></button>
            ))}
          </div>
        </section>
        {(books.data ?? []).length > 0 ? (
          <section className="method-block">
            <h3>关联书籍</h3>
            <div className="filter-options" role="radiogroup" aria-label="按书筛选">
              <button type="button" className="filter-option" aria-pressed={!filter.bookId} onClick={() => choose({ bookId: '' })}>全部书</button>
              {(books.data ?? []).map((book) => <button key={book.id} type="button" className="filter-option" aria-pressed={filter.bookId === book.id} onClick={() => choose({ bookId: book.id })}>{book.title}</button>)}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** 中央：我的方法列表，或选中方法的详情 */
export function MethodsPage({ methodId }: { methodId?: string }) {
  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus, methodId]);
  return methodId ? <MethodDetailView methodId={methodId} /> : <MethodList />;
}

function MethodList() {
  const heading = useRef<HTMLHeadingElement>(null);
  const filter = useMethodFilter((state) => state.filter);
  const methods = useMethods(filter);
  const setView = useUi((state) => state.setView);
  const filtered = Boolean(filter.q || filter.sourceKind || filter.bookId);
  return (
    <div className="page method-list-page" data-testid="method-list">
      <div className="page-heading">
        <div><button type="button" className="btn-text" onClick={() => setView({ kind: 'collection' })}>‹ 全部积累</button><h1 ref={heading} tabIndex={-1}>方法</h1><p>从结论和讨论中留下的写法，每条都带适用与不适用条件。</p></div>
        <button type="button" className="btn btn-primary" onClick={() => openMethodEditor({ source: { kind: 'manual' } })} data-testid="method-new">新建方法</button>
      </div>
      {methods.isLoading ? <section className="panel"><div className="list-skeleton">{[80, 60, 70].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%`, height: 48 }} />)}</div></section> : null}
      {methods.isError ? <section className="panel empty" role="alert"><p>没能读取方法库。</p><button type="button" className="btn" onClick={() => void methods.refetch()}>重试</button></section> : null}
      {methods.data && methods.data.length === 0 ? (
        <section className="method-empty">
          <Icon name={filtered ? 'search' : 'method'} />
          <h2>{filtered ? '没有符合筛选的方法' : '还没有方法'}</h2>
          {filtered ? (
            <button type="button" className="btn" onClick={() => {
              useMethodFilter.setState({ text: '', filter: {} });
              heading.current?.focus();
            }}>清空筛选</button>
          ) : <>
            <p>在「我的结论」或讨论中选择「存为方法」，就能在这里找到它。</p>
            <button type="button" className="btn" onClick={() => setView({ kind: 'library' })}>去书库</button>
          </>}
        </section>
      ) : null}
      {methods.data && methods.data.length > 0 ? (
        <section className="panel method-cards" aria-label={`我的方法 · ${methods.data.length}`}>
          <div className="panel-head"><span>我的方法 · {methods.data.length}</span></div>
          {methods.data.map((method) => (
            <button key={method.id} type="button" className="method-card" onClick={() => setView({ kind: 'method', methodId: method.id })} data-testid={`method-card-${method.id}`}>
              <span className="method-card-name">{method.name}</span>
              <span className="method-card-claim">{method.claim}</span>
              <span className="meta">{method.bookCount} 本书 · {method.caseCount} 个案例</span>
              <span className="method-source-tag">{SOURCE_LABELS[method.source.kind]}</span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}

/** 打开一个关联案例：节点回到分析现场并选中，旧版摘录只读 */
function openCase(link: MethodLink): void {
  const { setView } = useUi.getState();
  if (link.runId && link.bookId) {
    if (link.nodeId) useGraphUi.setState({ selection: link.nodeId, inspectorTab: 'detail' });
    setView({ kind: 'analysis', bookId: link.bookId, runId: link.runId });
  }
}

const KIND_LABEL: Record<MethodLink['kind'], string> = { conclusion: '结论', exercise: '历史摘录', node: '卡片', book: '书' };

function AnalyzeButton({ method }: { method: MethodDetail }) {
  const [open, setOpen] = useState(false);
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks, staleTime: 30_000, enabled: open });
  const setView = useUi((state) => state.setView);
  const setPendingRun = useUi((state) => state.setPendingRun);
  const hint = method.analysisHint;
  const start = (bookId: string): void => {
    setOpen(false);
    const same = hint && hint.bookId === bookId;
    setPendingRun({
      bookId, reason: `从方法「${method.name}」发起`,
      ...(hint ? { lensKey: hint.lensKey, lensVersion: hint.lensVersion } : {}),
      ...(same ? { chapterFrom: hint.chapterFrom, chapterTo: hint.chapterTo } : {}),
    });
    setView({ kind: 'analysis', bookId });
  };
  return (
    <span className="menu-anchor">
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="method-analyze">用它分析 ▾</button>
      {open ? (
        <div className="menu-popover" role="menu" onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}>
          <p className="meta">选一本书：预选这个方法关联的拆法{hint ? '与章节' : ''}，确认后才开始</p>
          {(books.data ?? []).map((book) => (
            <button key={book.id} type="button" role="menuitem" className="menu-item" onClick={() => start(book.id)}>
              {book.title}{hint?.bookId === book.id ? <span className="meta"> · 第 {hint.chapterFrom}–{hint.chapterTo} 章</span> : null}
            </button>
          ))}
          {books.data && books.data.length === 0 ? <p className="meta">书库里还没有书。</p> : null}
        </div>
      ) : null}
    </span>
  );
}

/** 方法详情：主张、条件、我的解释、按书分组的关联案例；从方法发起分析 */
function MethodDetailView({ methodId }: { methodId: string }) {
  const method = useMethod(methodId);
  const setView = useUi((state) => state.setView);
  const showToast = useUi((state) => state.showToast);
  const [removing, setRemoving] = useState(false);
  if (method.isError) return <div className="page"><div className="empty" role="alert"><p>{errorText(method.error)}</p><button type="button" className="btn" onClick={() => setView({ kind: 'method' })}>回到方法库</button></div></div>;
  if (!method.data) return <div className="page method-detail"><div className="list-skeleton">{[40, 90, 70, 80].map((width, index) => <div key={index} className="skeleton" style={{ width: `${width}%`, height: index === 0 ? 20 : 40 }} />)}</div></div>;
  const data = method.data;
  const unlink = async (link: MethodLink): Promise<void> => {
    try { await api.removeMethodLink(data.id, link.kind, link.refId); invalidateMethods(data.id); } catch (error) { showToast({ message: errorText(error) }); }
  };
  return (
    <div className="page method-detail" data-testid="method-detail">
      <div className="method-detail-head">
        <button type="button" className="btn-text" onClick={() => setView({ kind: 'method' })}>‹ 方法库</button>
        <h1>{data.name}<span className="user-pill">用户方法</span></h1>
        <span className="spacer" />
        <button type="button" className="btn btn-sm" onClick={() => openMethodEditor({ methodId: data.id })} data-testid="method-edit">编辑</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRemoving(true)}>删除</button>
      </div>
      <div className="method-detail-body">
        <section className="method-section"><h3>主张 <Capture kind="method" id={data.id} label="联系我的经历" /></h3><p data-testid="method-claim">{data.claim}</p></section>
        <section className="method-section" data-tone="applies"><h3>适用条件</h3><p>{data.appliesWhen || <span className="meta">没写</span>}</p></section>
        <section className="method-section" data-tone="not"><h3>不适用条件</h3><p>{data.notWhen}</p></section>
        <section className="method-section"><h3>我的解释</h3><p>{data.explanation}</p></section>
        <section className="method-section">
          <h3>关联证据与案例 <span className="meta">{data.bookCount} 本书 · {data.caseCount} 个案例 · 按书分组，不比较好坏</span></h3>
          {data.cases.length === 0 ? <p className="meta">还没有关联案例。在其他书的结论卡片上点「关联到已有方法」，就能把不同书里同一种写法放到一起。</p> : (
            <div className="case-groups" data-testid="method-cases">
              {data.cases.map((group) => (
                <div key={group.bookId ?? 'none'} className="case-group">
                  <p className="case-book">{group.bookTitle}</p>
                  <ul>
                    {group.links.map((link) => (
                      <li key={`${link.kind}:${link.refId}`} className="case-row">
                        <span className="case-kind">{KIND_LABEL[link.kind]}</span>
                        {link.kind === 'exercise' ? <span className="case-label">{link.label}</span> : <button type="button" className="case-label" onClick={() => openCase(link)} disabled={!link.runId} title={!link.runId ? '来源已删除' : '打开'}>{link.label}</button>}
                        <button type="button" className="btn-text" aria-label={`取消关联 ${link.label}`} onClick={() => void unlink(link)}>取消关联</button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="method-section"><h3>来源</h3><p className="meta">{data.source.label}</p></section>
      </div>
      <div className="method-foot">
        <span className="meta">分析前可以调整范围</span>
        <span className="spacer" />
        <AnalyzeButton method={data} />
      </div>
      {removing ? (
        <ConfirmDialog
          title={`删除方法「${data.name}」？`}
          message="方法会从方法库移除；它关联的结论和书都不受影响。"
          confirmLabel="删除"
          danger
          onCancel={() => setRemoving(false)}
          onConfirm={async () => { setRemoving(false); try { await api.deleteMethod(data.id); invalidateMethods(data.id); setView({ kind: 'method' }); } catch (error) { showToast({ message: errorText(error) }); } }}
        />
      ) : null}
    </div>
  );
}

/** 右侧：AI 建议草稿区，与已保存的方法物理分开；「采纳并编辑」进编辑器时表单是空的 */
export function DraftsPanel() {
  const drafts = useMethodDrafts();
  const list = drafts.data ?? [];
  const dismiss = async (id: string): Promise<void> => { await api.dismissMethodDraft(id).catch(() => undefined); invalidateMethods(); };
  return (
    <div className="inspector-content drafts-panel" data-testid="drafts-panel">
      <div className="panel-head"><span>AI 建议 · 未保存</span><span className="meta mono">{list.length}</span></div>
      <div className="inspector-scroll draft-list">
        {drafts.isLoading ? <div className="list-skeleton">{[70, 50].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div> : null}
        {!drafts.isLoading && list.length === 0 ? <p className="meta">AI 建议只会出现在这里，不会进方法库。在方法编辑器里点「让 AI 建议」可以请它起草一条，采纳时要用你自己的话重写。</p> : null}
        {list.map((draft) => (
          <DraftCard key={draft.id} draft={draft} onDismiss={() => void dismiss(draft.id)} onAdopt={() => openMethodEditor({ ...(draft.source.id ? { source: { kind: draft.source.kind, id: draft.source.id } } : {}), draftId: draft.id })} />
        ))}
      </div>
    </div>
  );
}
