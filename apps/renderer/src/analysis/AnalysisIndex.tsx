import { modifier } from '../lib/shortcut';
import { Icon } from '../workbench/Icon';
import { usePanelToggle } from '../workbench/usePanelToggle';
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { emptyFilters } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { useUi } from '../store';
import { useBook, useBookRuns, useChapters, useRunDetail, useRunGraph } from '../graph/data';
import { ANSWER_DEPTH_LABEL, DEPTH_LABEL, RUN_STATUS_LABEL, selectionPreview, shortDateTime } from '../graph/labels';
import { useGraphUi } from '../graph/state';
import { StartRunDialog } from './StartRunDialog';
import { useActiveRun } from './useActiveRun';

const STATUS_GLYPH: Record<string, string> = { queued: '○', running: '●', awaiting_scope: '❚❚', done: '✓', failed: '✕', cancelled: '■' };

/** 分析索引：当前书、真实运行、范围与镜头、章节结构（只来自本地真实数据）。 */
export function AnalysisIndex({ onSelect }: { onSelect?: () => void }) {
  const { bookId, runId } = useActiveRun();
  const setView = useUi((state) => state.setView);
  const { toggle } = usePanelToggle('sidebar');
  const book = useBook(bookId ?? '');
  const runs = useBookRuns(bookId ?? '');
  const run = useRunDetail(runId);
  const graph = useRunGraph(runId);
  const chapters = useChapters(bookId ?? '');
  const lenses = useQuery({ queryKey: ['lens'], queryFn: async () => { await api.seedBuiltinLens(); return api.listLens(); }, staleTime: 60_000 });
  const filters = useGraphUi((state) => state.filters);
  const setFilters = useGraphUi((state) => state.setFilters);
  const [starting, setStarting] = useState(false);
  const newRun = useRef<HTMLButtonElement>(null);
  const client = useQueryClient();
  type RunItem = Awaited<ReturnType<typeof api.listBookRuns>>[number];
  const [removing, setRemoving] = useState<RunItem | null>(null);

  const lensName = useMemo(() => new Map((lenses.data ?? []).map((lens) => [lens.id, lens.name])), [lenses.data]);
  const sortedRuns = useMemo(() => [...(runs.data ?? [])].sort((a, b) => ((a.startedAt ?? '') < (b.startedAt ?? '') ? 1 : -1)), [runs.data]);
  const describe = (item: RunItem) => {
    const title = item.target ? '重新检查 · ' + item.target.title : item.question ?? lensName.get(item.lensId) ?? '拆法';
    const preview = item.scope.selection ? ' ' + selectionPreview(item.scope.selection) : '';
    const depth = (item.question ? ANSWER_DEPTH_LABEL : DEPTH_LABEL)[item.depth];
    return `${title}${preview} · ${depth} · ${shortDateTime(item.startedAt)} · ${RUN_STATUS_LABEL[item.status]}`;
  };
  const remove = useMutation({
    mutationFn: api.deleteRun,
    onSuccess: async ({ runId: deleted }) => {
      const key = ['runs', bookId];
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<RunItem[]>(key, (items) => items?.filter((item) => item.id !== deleted));
      useGraphUi.setState((state) => ({
        stack: state.stack.filter((token) => token.runId !== deleted),
        ...(deleted === runId ? { selection: null, picks: [], filters: emptyFilters(), evidenceIndex: 0 } : {}),
      }));
      if (deleted === runId && bookId) setView({ kind: 'analysis', bookId });
      useUi.getState().forgetViews(entry => entry.kind === 'analysis' && entry.runId === deleted);
      setRemoving(null);
      // 重新检查的结果仍保留，但不能再跳回已删除的原卡片。
      if (run.data?.target?.runId === deleted) void client.invalidateQueries({ queryKey: ['run', runId] });
      for (const queryKey of [key, ['books'], ['records'], ['book-outline', bookId], ['outline-stage', bookId]]) {
        void client.invalidateQueries({ queryKey });
      }
      requestAnimationFrame(() => {
        const current = newRun.current?.closest('section')?.querySelector<HTMLButtonElement>('[data-current="true"]');
        (current ?? newRun.current)?.focus();
      });
    },
  });
  const counts = useMemo(() => {
    const map = new Map<number, number>();
    for (const node of graph.data?.nodes ?? []) if (node.chapterOrdinal !== null) map.set(node.chapterOrdinal, (map.get(node.chapterOrdinal) ?? 0) + 1);
    return map;
  }, [graph.data]);
  const scope = run.data?.scope;
  const scopeChapters = useMemo(() => {
    const list = chapters.data ?? [];
    const ordinals = new Set<number>(counts.keys());
    if (scope) for (let ordinal = scope.chapterFrom; ordinal <= scope.chapterTo; ordinal += 1) ordinals.add(ordinal);
    return list.filter((chapter) => ordinals.has(chapter.ordinal));
  }, [chapters.data, counts, scope]);
  const unplaced = (graph.data?.nodes ?? []).filter((node) => node.chapterOrdinal === null).length;

  if (!bookId) return null;
  return (
    <aside className="sidebar analysis-index" aria-label="分析索引" tabIndex={-1} data-region="sidebar">
      <div className="panel-head"><span>分析索引</span><button type="button" className="icon-button" onClick={toggle} aria-label="收起分析索引" title={`${modifier}+B`}><Icon name="left" /></button></div>
      <div className="index-scroll">
        <section className="index-section">
          <div className="index-book">
            <span className="index-book-title">{book?.title ?? '…'}</span>
            <span className="meta">{book ? `${book.chapterCount.toLocaleString('zh-CN')} 章 · ${(book.charCount / 10000).toFixed(1)} 万字` : ''}</span>
          </div>
          {!run.data?.question && <button type="button" className="btn btn-sm index-read" onClick={() => setView({ kind: 'reader', bookId })}>回到阅读</button>}
        </section>

        <section className="index-section">
          <h3 className="index-label">记录<button ref={newRun} type="button" className="index-action" onClick={() => setStarting(true)} data-testid="new-run">新建分析</button></h3>
          {runs.isLoading ? <div className="skeleton" style={{ width: '70%' }} /> : sortedRuns.length === 0 ? <p className="index-empty">尚无分析记录。</p> : (
            <ul className="index-list">
              {sortedRuns.map((item) => (
                <li key={item.id} className="index-run">
                  <button
                    type="button"
                    className="index-item"
                    data-current={item.id === runId}
                    data-status={item.status}
                    data-testid={`run-item-${item.id}`}
                    title={describe(item)}
                    onClick={() => { setView({ kind: 'analysis', bookId, runId: item.id }); useGraphUi.setState({ selection: null, filters: emptyFilters(), inspectorTab: 'detail' }); onSelect?.(); }}
                  >
                    <span className="index-glyph" aria-hidden="true">{STATUS_GLYPH[item.status] ?? '○'}</span>
                    <span className="index-text">
                      {item.target ? <span data-testid="run-recheck" title={`重新检查「${item.target.title}」`}>重新检查 · {item.target.title}</span>
                        : item.question ? <span className="index-question" data-testid="run-question">问 · {item.question}</span> : lensName.get(item.lensId) ?? '拆法'}
                      {item.depth === 'deep' && <span className="index-sub" data-testid="run-depth">{item.question ? '·详答' : '·深入'}</span>}
                      {item.scope.selection && <span className="index-quote">{selectionPreview(item.scope.selection)}</span>}
                      <span className="sr-only"> · {RUN_STATUS_LABEL[item.status]}</span>
                    </span>
                    <span className="meta mono">{shortDateTime(item.startedAt)}</span>
                  </button>
                  {['done', 'failed', 'cancelled'].includes(item.status) ? (
                    <button type="button" className="index-delete" aria-label={`删除分析 · ${describe(item)}`}
                      onClick={() => { remove.reset(); setRemoving(item); }}>删除</button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        {scope ? (
          <section className="index-section">
            <h3 className="index-label">范围</h3>
            <p className="index-fact">第 {scope.chapterFrom}{scope.chapterFrom !== scope.chapterTo && '–' + scope.chapterTo} 章 · {run.data && (run.data.question ? ANSWER_DEPTH_LABEL : DEPTH_LABEL)[run.data.depth]} · <span className="mono">{run.data?.modelRef.modelId}</span></p>
          </section>
        ) : null}

        {!run.data?.question && scopeChapters.length > 0 ? (
          <section className="index-section">
            <h3 className="index-label">章节结构{filters.chapter !== null ? <button type="button" className="index-action" onClick={() => setFilters({ ...filters, chapter: null })}>显示全部</button> : null}</h3>
            <ul className="index-list">
              {scopeChapters.map((chapter) => (
                <li key={chapter.ordinal}>
                  <button
                    type="button"
                    className="index-item"
                    data-current={filters.chapter === chapter.ordinal}
                    aria-pressed={filters.chapter === chapter.ordinal}
                    title="只看这一章的卡片（筛选不改数据）"
                    onClick={() => setFilters({ ...filters, chapter: filters.chapter === chapter.ordinal ? null : chapter.ordinal })}
                  >
                    <span className="index-dot" data-has={(counts.get(chapter.ordinal) ?? 0) > 0} aria-hidden="true" />
                    <span className="index-text">{chapter.title}</span>
                    <span className="meta mono">{counts.get(chapter.ordinal) ?? 0}</span>
                  </button>
                </li>
              ))}
            </ul>
            {unplaced > 0 ? <p className="index-empty">另有 {unplaced} 张卡片的证据待定位，未归章。</p> : null}
          </section>
        ) : null}
      </div>
      {removing ? (
        <Modal title="删除这条分析记录？" width={440} onClose={() => { if (!remove.isPending) setRemoving(null); }}>
          <div className="modal-body">
            <p style={{ overflowWrap: 'anywhere' }}>{describe(removing)}</p>
            <p>{removing.question ? '这次提问、回答、原文依据、追问和你的结论' : '本次分析的卡片、关系、证据、讨论和你的结论'}都会删除，无法撤销。原文、其他分析和已保存的引用摘录会保留。</p>
            {remove.error ? <p className="field-error" role="alert">{remove.error.message} 请重试或取消。</p> : null}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" disabled={remove.isPending} onClick={() => setRemoving(null)}>取消</button>
            <button type="button" className="btn btn-danger" disabled={remove.isPending} onClick={() => remove.mutate(removing.id)}>
              {remove.isPending ? '正在删除…' : '确认删除'}
            </button>
          </div>
        </Modal>
      ) : null}
      {starting ? <StartRunDialog bookId={bookId} onCancel={() => setStarting(false)} onStarted={(id) => { setStarting(false); setView({ kind: 'analysis', bookId, runId: id }); useGraphUi.setState({ selection: null, filters: emptyFilters(), inspectorTab: 'detail' }); }} /> : null}
    </aside>
  );
}
