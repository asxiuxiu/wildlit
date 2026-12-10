import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { filterGraph, type GraphEvidence, type ViewKey } from '@inkframe/shared';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi } from '../store';
import { useBook, useChapters, useRunDetail, useRunGraph } from '../graph/data';
import { useLive, useRunStream } from '../graph/live';
import { useGraphUi } from '../graph/state';
import { viewScroll } from '../graph/scroll';
import { FilterBar } from '../graph/FilterBar';
import { ViewTabs } from '../graph/ViewTabs';
import { GraphCanvas } from '../graph/canvas/GraphCanvas';
import { StructureTree } from '../graph/tree/StructureTree';
import { NodeTable } from '../graph/table/NodeTable';
import { MismatchDialog } from '../graph/inspector/MismatchDialog';
import { PickBar } from '../graph/PickBar';
import { goto } from '../reader/jump';
import { readStats } from './timeline';
import { ScopeRequestDialog } from './ScopeRequestDialog';
import { StartRunDialog } from './StartRunDialog';
import { useActiveRun } from './useActiveRun';
import { Term } from '../components/Glossary';

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable);
}

export function AnalysisPage() {
  const { bookId, runId, runsLoading } = useActiveRun();
  const setView = useUi((state) => state.setView);
  const currentChapter = useUi((state) => state.currentChapter);
  const book = useBook(bookId ?? '');
  const chapters = useChapters(bookId ?? '');
  const run = useRunDetail(runId);
  const graphQuery = useRunGraph(runId);
  const view = useGraphUi((state) => state.view);
  const setGraphView = useGraphUi((state) => state.setView);
  const selection = useGraphUi((state) => state.selection);
  const select = useGraphUi((state) => state.select);
  const filters = useGraphUi((state) => state.filters);
  const setFilters = useGraphUi((state) => state.setFilters);
  const restore = useGraphUi((state) => state.restore);
  const inflight = useLive((state) => state.inflight);
  const handoff = useLive((state) => state.handoff);
  const [starting, setStarting] = useState(false);
  const pendingRun = useUi((state) => state.pendingRun);
  const setPendingRun = useUi((state) => state.setPendingRun);
  const fromMethod = pendingRun && pendingRun.bookId === bookId ? pendingRun : null;
  useEffect(() => { if (fromMethod) setStarting(true); }, [fromMethod]);
  const [mismatch, setMismatch] = useState<GraphEvidence | null>(null);
  const [restoreToken] = useState(() => restore);

  useRunStream(runId, bookId ?? '');

  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus, runId]);

  const fullGraph = graphQuery.data;
  const graph = useMemo(() => (fullGraph ? filterGraph(fullGraph, filters) : undefined), [fullGraph, filters]);
  const status = run.data?.status;
  const live = status === 'running' || status === 'queued' || status === 'awaiting_scope';

  // 选中节点时预取证据所在章的正文，跳转时直接落位，不等网络
  useEffect(() => {
    if (!selection || !fullGraph || !bookId || !chapters.data) return;
    const ordinals = new Set((fullGraph.evidence[selection] ?? []).flatMap((item) => (item.anchor ? [item.anchor.chapterOrdinal] : [])));
    for (const ordinal of ordinals) {
      const chapter = chapters.data.find((item) => item.ordinal === ordinal);
      if (!chapter) continue;
      void queryClient.prefetchQuery({ queryKey: ['blocks', bookId, chapter.startBlock, chapter.endBlock], queryFn: () => api.getBlocks(bookId, chapter.startBlock, chapter.endBlock), staleTime: 60_000 });
    }
  }, [selection, fullGraph, bookId, chapters.data]);

  // 返回原分析位置：焦点回到跳转前的节点或证据行，然后丢弃这次恢复
  useEffect(() => {
    if (!restoreToken || !fullGraph) return;
    const timer = window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>(`[data-focus-id="${CSS.escape(restoreToken.focus.id)}"]`);
      const focusable = target?.matches('button, [tabindex]') ? target : target?.querySelector<HTMLElement>('button') ?? target?.closest<HTMLElement>('[tabindex]');
      focusable?.focus({ preventScroll: true });
      useGraphUi.getState().setRestore(null);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [restoreToken, fullGraph]);

  useEffect(() => { viewScroll.current = restoreToken?.scrollTop ?? 0; }, [view, restoreToken]);

  const open = (nodeId: string, index?: number): void => {
    if (!fullGraph || !bookId || !runId) return;
    const evidence = fullGraph.evidence[nodeId] ?? [];
    const target = index ?? Math.max(0, evidence.findIndex((item) => item.located));
    select(nodeId);
    if (!evidence[target]?.located) {
      setMismatch(evidence[target] ?? null);
      return;
    }
    useGraphUi.getState().setEvidenceIndex(target);
    goto({ bookId, runId, nodeId, evidence, index: target, focus: 'graph-node' });
  };

  // 键盘：1 2 3 切视图，[ ] 切证据，Ctrl+J 收起运行坞
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || isTyping(event.target) || document.querySelector('.modal-overlay')) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const state = useGraphUi.getState();
        state.setDockOpen(!state.dockOpen);
        return;
      }
      if (mod || event.altKey) return;
      if (event.key === '1' || event.key === '2' || event.key === '3') {
        event.preventDefault();
        setGraphView(event.key as ViewKey);
        return;
      }
      if ((event.key === '[' || event.key === ']') && selection && fullGraph) {
        const evidence = fullGraph.evidence[selection] ?? [];
        if (evidence.length < 2) return;
        event.preventDefault();
        const state = useGraphUi.getState();
        state.setEvidenceIndex((state.evidenceIndex + (event.key === ']' ? 1 : -1) + evidence.length) % evidence.length);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selection, fullGraph, setGraphView]);

  if (!bookId) return null;

  const header = (
    <header className="graph-head">
      <div className="graph-head-row">
        <h1 className="graph-title">{book?.title ?? '…'}<span className="meta"> · 拆书分析</span></h1>
        <ViewTabs view={view} onChange={setGraphView} />
        <span className="spacer" />
        {fullGraph ? <span className="graph-count meta" data-testid="graph-count">{graph!.nodes.length === fullGraph.nodes.length ? `${fullGraph.nodes.length} 张卡片 · ${fullGraph.edges.length} 条关系` : `显示 ${graph!.nodes.length} / ${fullGraph.nodes.length} 张卡片`}</span> : null}
        <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="sidebar" aria-label="打开分析索引">索引</button>
        <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="inspector" aria-label="打开卡片详情">详情</button>
      </div>
      {run.data?.target ? (
        <p className="recheck-banner" data-testid="recheck-banner">
          <span>重新检查「{run.data.target.title}」：只回答这一个角度，原卡片与你的结论没有改动。</span>
          <button type="button" className="btn-text" onClick={() => { const target = run.data!.target!; useGraphUi.setState({ selection: target.nodeId }); setView({ kind: 'analysis', bookId, runId: target.runId }); }}>回到原卡片</button>
        </p>
      ) : null}
      {fullGraph ? <FilterBar graph={fullGraph} filters={filters} onChange={setFilters} /> : null}
    </header>
  );

  let body: ReactNode;
  if (!runId) {
    body = runsLoading ? <div className="canvas-skeleton"><div className="skeleton-card" /><div className="skeleton-card" /><div className="skeleton-card" /></div> : (
      <div className="graph-state" data-testid="analysis-empty">
        <h2>这本书还没有分析记录</h2>
        <p>选择 1–5 章和拆法，AI 会读原文、摘出原文依据、写成一张张卡片。每一步读了哪里、写了什么，你都能看到。</p>
        <button type="button" className="btn btn-primary" onClick={() => setStarting(true)}>开始分析</button>
        <p className="meta">第一次用？不确定从哪拆，可以先选第 1–3 章用「黄金三章」，或者在阅读时选中一段点「就这段提问」。<Term k="card">卡片是什么</Term></p>
      </div>
    );
  } else if (graphQuery.isError && !fullGraph) {
    body = (
      <div className="graph-state" role="alert">
        <h2>分析结果没有加载出来</h2>
        <p className="mono meta">{(graphQuery.error as Error).message}</p>
        <button type="button" className="btn" onClick={() => void graphQuery.refetch()}>重试</button>
      </div>
    );
  } else if (!fullGraph || !graph) {
    body = <div className="canvas-skeleton" aria-busy="true" aria-label="正在载入分析"><div className="skeleton-card" /><div className="skeleton-card" /><div className="skeleton-card" /></div>;
  } else if (fullGraph.nodes.length === 0 && inflight.length === 0) {
    const stats = readStats(run.data?.toolCalls ?? []);
    if (live) {
      const chapterNo = stats.lastChapter ?? run.data?.scope.chapterFrom ?? 1;
      body = (
        <div className="graph-state" data-testid="analysis-reading">
          <h2>正在读取第 {chapterNo} 章…</h2>
          <p>已读 {stats.paragraphs.toLocaleString('zh-CN')} 段。卡片会在证据定位成功后逐个出现在这里。</p>
        </div>
      );
    } else {
      const calls = run.data?.toolCalls ?? [];
      const rejected = calls.filter((call) => call.tool === 'create_node' && !call.ok).length;
      const reason = run.data?.stopReason?.startsWith('budget:') ? '额度用完了，AI 在写出卡片之前就停下了。' : rejected > 0 ? `${rejected} 次写卡片都因原文依据在书里找不到而被退回。` : calls.length === 0 ? '模型没有调用任何工具。' : run.data?.status === 'failed' ? `运行失败：${run.data.error ?? '未知错误'}` : run.data?.status === 'cancelled' ? '运行在产生卡片前被取消。' : '模型没有创建卡片。';
      body = (
        <div className="graph-state" data-testid="analysis-zero">
          <h2>这次运行没有产生卡片</h2>
          <p>{reason}</p>
          <button type="button" className="btn btn-primary" onClick={() => setStarting(true)}>重新运行</button>
        </div>
      );
    }
  } else {
    const common = { selection, onSelect: select, onOpen: (id: string) => open(id) };
    body = (
      <div className="graph-view" key={view} data-view={view}>
        {view === '1' ? <StructureTree runId={runId} bookId={bookId} bookTitle={book?.title ?? ''} graph={graph} currentChapter={currentChapter} initialScrollTop={restoreToken?.view === '1' ? restoreToken.scrollTop : undefined} {...common} /> : null}
        {view === '2' ? <GraphCanvas runId={runId} graph={graph} fullGraph={fullGraph} inflight={live ? inflight : []} handoff={handoff} live={live} initialViewport={restoreToken ? { zoom: restoreToken.canvas.zoom, x: restoreToken.canvas.pan.x, y: restoreToken.canvas.pan.y } : null} {...common} /> : null}
        {view === '3' ? <NodeTable runId={runId} graph={graph} initialScrollTop={restoreToken?.view === '3' ? restoreToken.scrollTop : undefined} {...common} /> : null}
      </div>
    );
  }

  return (
    <div className="analysis-page" data-testid="analysis-page">
      {header}
      <div className="graph-body">{body}<PickBar runId={runId} /></div>
      {run.data?.status === 'awaiting_scope' && run.data.scopeRequest ? <ScopeRequestDialog runId={run.data.id} request={run.data.scopeRequest} chapters={chapters.data ?? []} /> : null}
      {starting ? (
        <StartRunDialog
          bookId={bookId}
          defaultFrom={fromMethod?.chapterFrom ?? run.data?.scope.chapterFrom ?? 1}
          defaultTo={fromMethod?.chapterTo ?? run.data?.scope.chapterTo ?? 3}
          {...(fromMethod?.lensKey ? { defaultLens: `${fromMethod.lensKey}:${fromMethod.lensVersion ?? 1}` } : {})}
          {...(fromMethod ? { reason: fromMethod.reason } : {})}
          {...(fromMethod?.question ? { defaultQuestion: fromMethod.question } : {})}
          onCancel={() => { setStarting(false); setPendingRun(null); }}
          onStarted={(id) => { setStarting(false); setPendingRun(null); setView({ kind: 'analysis', bookId, runId: id }); useGraphUi.setState({ selection: null }); }}
        />
      ) : null}
      {mismatch ? <MismatchDialog evidence={mismatch} runId={runId} onClose={() => setMismatch(null)} /> : null}
    </div>
  );
}
