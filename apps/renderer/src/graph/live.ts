import { useEffect } from 'react';
import { create } from 'zustand';
import type { RunBudget, RunEvent, RunUsage } from '@inkframe/shared';
import { streamRunEvents } from '../lib/api';
import { queryClient } from '../lib/queryClient';

export interface InflightCall {
  callId: string;
  tool: string;
  args: unknown;
  startedAt: number;
}

interface LiveState {
  runId: string | null;
  connected: boolean;
  budget: RunBudget | null;
  usage: RunUsage | null;
  inflight: InflightCall[];
  /** 占位 callId → 实体节点 id，画布据此把占位位置交给实体，避免跳动 */
  handoff: Record<string, string>;
  ended: boolean;
  lastEventAt: number;
  reset: (runId: string | null) => void;
  apply: (event: RunEvent) => void;
}

export const useLive = create<LiveState>((set) => ({
  runId: null,
  connected: false,
  budget: null,
  usage: null,
  inflight: [],
  handoff: {},
  ended: false,
  lastEventAt: 0,
  reset: (runId) => set({ runId, connected: runId !== null, budget: null, usage: null, inflight: [], handoff: {}, ended: false, lastEventAt: 0 }),
  apply: (event) => set((state) => {
    const now = Date.now();
    switch (event.t) {
      case 'run.start':
        return { budget: event.budget, lastEventAt: now };
      case 'budget':
        return { usage: event.used, lastEventAt: now };
      case 'tool.start':
        return { inflight: [...state.inflight.filter((call) => call.callId !== event.callId), { callId: event.callId, tool: event.tool, args: event.args, startedAt: now }], lastEventAt: now };
      case 'tool.end': {
        const handoff = event.created?.kind === 'node' ? { ...state.handoff, [event.callId]: event.created.id } : state.handoff;
        return { inflight: state.inflight.filter((call) => call.callId !== event.callId), handoff, lastEventAt: now };
      }
      case 'run.end':
        return { inflight: [], ended: true, connected: false, lastEventAt: now };
      default:
        return { lastEventAt: now };
    }
  }),
}));

let refreshTimer: number | undefined;

function scheduleRefresh(runId: string, bookId: string, immediate = false): void {
  window.clearTimeout(refreshTimer);
  const run = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['graph', runId] });
    void queryClient.invalidateQueries({ queryKey: ['run', runId] });
    void queryClient.invalidateQueries({ queryKey: ['runs', bookId] });
  };
  if (immediate) run();
  else refreshTimer = window.setTimeout(run, 60);
}

/**
 * 订阅运行事件流，并在对象真正落库后刷新共享的 SemanticGraph。
 * 已结束的运行也连接一次：服务端回放事件（取得预算用量）后立即关闭。
 */
export function useRunStream(runId: string | undefined, bookId: string): void {
  useEffect(() => {
    const live = useLive.getState();
    if (!runId) {
      live.reset(null);
      return;
    }
    live.reset(runId);
    return streamRunEvents(runId, (event) => {
      useLive.getState().apply(event);
      if (event.t === 'tool.end' || event.t === 'scope.request') scheduleRefresh(runId, bookId);
      if (event.t === 'run.end') scheduleRefresh(runId, bookId, true);
    }, { onEnd: () => { useLive.setState({ connected: false }); scheduleRefresh(runId, bookId, true); } });
  }, [runId, bookId]);
}
