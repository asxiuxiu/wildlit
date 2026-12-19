import { Modal } from '../components/Modal';
import { modifier } from '../lib/shortcut';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChapterRow, RunDepth, RunGraphResponse, RunStatus } from '@inkframe/shared';
import { RUN_BUDGETS } from '@inkframe/shared';
import { VirtualList } from '../components/VirtualList';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi } from '../store';
import { useLive } from '../graph/live';
import { RUN_STATUS_LABEL, shortTime, stopReasonText } from '../graph/labels';
import { useGraphUi } from '../graph/state';
import { buildTimeline, type TimelineRow, type ToolCallRecord } from './timeline';


export interface RunDetail {
  id: string;
  question: string | null;
  bookId: string;
  depth: RunDepth;
  status: RunStatus;
  paused: boolean;
  stopReason: string | null;
  tokenIn: number;
  tokenOut: number;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  toolCalls: ToolCallRecord[];
}

function duration(start: string | null, end: string | null): string {
  if (!start) return '';
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function Meter({ label, used, max, unit }: { label: string; used: number | null; max: number; unit?: string }) {
  const ratio = used === null ? 0 : Math.min(1, used / max);
  const format = (value: number): string => (value >= 10_000 ? `${(value / 1000).toFixed(1)}k` : value.toLocaleString('zh-CN'));
  return (
    <span className="meter" data-high={ratio > 0.8} title={`${label} ${used ?? '—'} / ${max}${unit ?? ''}`}>
      <span className="meter-label">{label}</span>
      <span className="meter-value mono">{used === null ? '—' : format(used)}<span className="meter-max">/{format(max)}</span></span>
      <span className="meter-bar"><span style={{ transform: `scaleX(${ratio})` }} /></span>
    </span>
  );
}

function StatusPill({ run, nodes, edges }: { run: RunDetail; nodes: number; edges: number }) {
  const stop = stopReasonText(run.stopReason);
  const budgetStop = run.stopReason?.startsWith('budget:');
  let glyph = '●';
  let tone = 'accent';
  let text: string = RUN_STATUS_LABEL[run.status];
  if (run.status === 'running' && run.paused) { glyph = '❚❚'; tone = 'muted'; text = '已暂停'; }
  else if (run.status === 'awaiting_scope') { glyph = '❚❚'; tone = 'warn'; text = '等待你确认范围'; }
  else if (run.status === 'done') {
    glyph = budgetStop ? '■' : '✓';
    tone = budgetStop ? 'warn' : 'ok';
    const result = run.question ? '回答已完成' : `已完成 · ${nodes} 张卡片${edges ? ' ' + edges + ' 条关系' : ''}`;
    text = budgetStop ? `已停止 · ${stop}` : `${result} · 用了 ${duration(run.startedAt, run.endedAt)}`;
  }
  else if (run.status === 'cancelled') { glyph = '■'; tone = 'muted'; text = run.question ? '已取消提问' : `已取消 · 保留 ${nodes} 张卡片`; }
  else if (run.status === 'failed') { glyph = '✕'; tone = 'danger'; text = `失败 · ${(run.error ?? '').split(':')[0] || '未知错误'}`; }
  return <span className="run-pill" data-tone={tone} data-testid="run-status"><span aria-hidden="true">{glyph}</span>{text}</span>;
}

interface RunDockProps {
  run: RunDetail | undefined;
  graph: RunGraphResponse | undefined;
  chapters: ChapterRow[];
}

export function RunDock({ run, graph, chapters }: RunDockProps) {
  const asking = !!run?.question;
  const open = useGraphUi((state) => asking ? state.answerDockOpen : state.dockOpen);
  const setOpen = useGraphUi((state) => asking ? state.setAnswerDockOpen : state.setDockOpen);
  const select = useGraphUi((state) => state.select);
  const inflight = useLive((state) => state.inflight);
  const usage = useLive((state) => state.usage);
  const liveBudget = useLive((state) => state.budget);
  const budget = liveBudget ?? RUN_BUDGETS[run?.depth ?? 'quick'];
  const [showDetail, setShowDetail] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const listBox = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => buildTimeline(run?.toolCalls ?? [], inflight, graph, chapters, asking), [run?.toolCalls, inflight, graph, chapters, asking]);
  const detail = rows.find((row) => row.key === picked) ?? null;
  const active = run?.status === 'running' || run?.status === 'awaiting_scope' || run?.status === 'queued';

  // 新事件到来时，只有用户停在底部才跟到底，不抢视野
  useEffect(() => {
    if (!atBottom) return;
    const element = listBox.current?.querySelector<HTMLElement>('.vlist');
    element?.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
  }, [rows.length, atBottom, open]);

  if (!run) return null;

  const act = async (action: 'pause' | 'resume' | 'cancel'): Promise<void> => {
    setBusy(true);
    try {
      if (action === 'pause') await api.pauseRun(run.id);
      else if (action === 'resume') await api.resumeRun(run.id);
      else await api.cancelRun(run.id);
    } catch (error) {
      useUi.getState().setNotice(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: ['run', run.id] });
      void queryClient.invalidateQueries({ queryKey: ['graph', run.id] });
    }
  };

  const openRow = (row: TimelineRow): void => {
    setPicked(row.key);
    if (window.matchMedia('(max-width: 959px)').matches) setShowDetail(true);
    if (row.nodeId) select(row.nodeId);
  };

  const jumpRow = (row: TimelineRow): void => {
    if (!row.target) return;
    useUi.getState().requestJump({ bookId: run.bookId, chapterOrdinal: row.target.chapterOrdinal, blockId: row.target.blockId });
    useUi.getState().setView({ kind: 'reader', bookId: run.bookId, chapterOrdinal: row.target.chapterOrdinal });
  };

  const panel = (
    <aside className="run-detail" aria-label="调用详情">
      {detail ? (
        <>
          <div className="run-detail-head"><span>{detail.toolLabel}</span>{detail.record?.durationMs !== null && detail.record?.durationMs !== undefined ? <span className="meta mono">{detail.record.durationMs} ms</span> : null}</div>
          {detail.reason ? <p className="run-detail-reason">原因：{detail.reason}</p> : null}
          <pre className="run-detail-args mono">{JSON.stringify(detail.record?.args ?? {}, null, 2)}</pre>
          {detail.record ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => void navigator.clipboard?.writeText(JSON.stringify({ tool: detail.tool, seq: detail.seq, ok: detail.record?.ok, error: detail.record?.error, args: detail.record?.args }, null, 2))}>复制诊断</button> : null}
        </>
      ) : (
        <p className="run-empty">{run.status === 'failed' && run.error ? run.error : '选择一条调用查看参数与原因。完整提示词与原始响应不在这里展示。'}</p>
      )}
    </aside>
  );
  const tokens = usage ? usage.tokensOut : run.tokenOut || null;
  return (
    <section className="run-dock" data-open={open} aria-label="AI 工作记录" tabIndex={-1} data-region="dock" data-testid="run-dock">
      <header className="run-dock-head">
        <button type="button" className="run-dock-title" onClick={() => setOpen(!open)} aria-expanded={open} title={`${modifier}+J`}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" data-open={open}><path d="M3 7.5 6 4.5 9 7.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          AI 工作记录
        </button>
        <StatusPill run={run} nodes={graph?.nodes.length ?? 0} edges={graph?.edges.length ?? 0} />
        <span className="run-meters">
          <Meter label="步数" used={usage?.steps ?? null} max={budget.maxSteps} />
          <Meter label="已读" used={usage?.chars ?? null} max={budget.maxChars} unit=" 字" />
          <Meter label="输出 token" used={tokens} max={budget.maxTokensOut} />
        </span>
        <span className="spacer" />
        {active && run.status === 'running' && !run.paused ? <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act('pause')}>暂停</button> : null}
        {active && run.status === 'running' && run.paused ? <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act('resume')}>继续</button> : null}
        {active ? <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void act('cancel')}>取消运行</button> : null}
      </header>
      {open ? (
        <div className="run-dock-body">
          <div className="run-timeline" ref={listBox}>
            {rows.length === 0 ? <p className="run-empty">{active ? '等待第一个工具调用…' : '这次运行没有工具调用记录。'}</p> : (
              <VirtualList
                items={rows}
                rowHeight={30}
                ariaLabel="工具调用"
                getKey={(row) => row.key}
                onScrollTop={(top) => {
                  const element = listBox.current?.querySelector<HTMLElement>('.vlist');
                  if (element) setAtBottom(top + element.clientHeight >= element.scrollHeight - 8);
                }}
                renderRow={(row) => (
                  <div className="call-row" data-failed={row.failed} data-running={row.running} data-picked={row.key === picked} role="listitem">
                    <button type="button" className="call-open" title={row.summary} onClick={() => openRow(row)}>
                      <span className="call-time mono">{row.at ? shortTime(row.at) : '··'}</span>
                      <span className="call-tool">{row.toolLabel}</span>
                      <span className="call-summary">{row.summary}</span>
                      {row.chip ? <span className="call-chip" data-tone={row.chip.tone}>{row.chip.text}</span> : null}
                    </button>
                    {row.target ? <button type="button" className="call-jump" onClick={(event) => { event.stopPropagation(); jumpRow(row); }} aria-label="跳到原文">跳</button> : <span className="call-jump-space" />}
                  </div>
                )}
              />
            )}
          </div>
          {showDetail && detail ? (
            <Modal title="调用详情" onClose={() => setShowDetail(false)}>{panel}</Modal>
          ) : panel}
        </div>
      ) : null}
    </section>
  );
}
