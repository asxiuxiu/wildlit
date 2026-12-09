import type { RunEvent } from '@inkframe/shared';

type Listener = (event: RunEvent) => void;

/** 进程内事件总线：journal 落库后发布，SSE 订阅。 */
const listeners = new Map<string, Set<Listener>>();

export function publishRunEvent(runId: string, event: RunEvent): void {
  for (const listener of listeners.get(runId) ?? []) {
    try {
      listener(event);
    } catch {
      // 单个订阅者出错不影响运行
    }
  }
}

export function subscribeRunEvents(runId: string, listener: Listener): () => void {
  let set = listeners.get(runId);
  if (!set) {
    set = new Set();
    listeners.set(runId, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) listeners.delete(runId);
  };
}
