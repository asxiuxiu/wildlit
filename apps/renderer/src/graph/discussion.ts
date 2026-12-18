import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import type { DiscussRequest, ThreadMessage } from '@inkframe/shared';
import { api, ApiError, streamDiscussion } from '../lib/api';
import { queryClient } from '../lib/queryClient';

export interface NodeThread {
  threadId: string | null;
  messages: ThreadMessage[];
}

export const threadKey = (nodeId: string) => ['discussion', nodeId] as const;

/** 节点的讨论：一节点一线程；没有讨论过时 threadId 为 null */
export function useNodeThread(nodeId: string | undefined) {
  return useQuery({
    queryKey: threadKey(nodeId ?? ''),
    enabled: nodeId !== undefined,
    staleTime: 30_000,
    queryFn: async (): Promise<NodeThread> => {
      const thread = (await api.listThreads(nodeId!))[0];
      return { threadId: thread?.id ?? null, messages: thread ? await api.listMessages(thread.id) : [] };
    },
  });
}

export function useNodeConclusions(nodeId: string | undefined) {
  return useQuery({ queryKey: ['conclusions', nodeId], queryFn: () => api.listConclusions(nodeId!), enabled: nodeId !== undefined, staleTime: 30_000 });
}

export interface DiscussionStream {
  status: 'streaming' | 'stopped' | 'error';
  /** 本轮原话尚未收到本地服务的保存确认，此时不能用「重新回复」替代原请求。 */
  awaitingSave: boolean;
  /** 推理模型还在思考、尚未输出正文 */
  thinking: boolean;
  text: string;
  model: string;
  error: { code: string; message: string } | null;
  controller: AbortController;
}

interface DiscussionState {
  streams: Record<string, DiscussionStream>;
  send: (input: { nodeId: string; runId: string; body: DiscussRequest; onSaved?: () => void }) => Promise<void>;
  stop: (nodeId: string) => void;
  dismiss: (nodeId: string) => void;
}

const append = (nodeId: string, message: ThreadMessage): void => {
  queryClient.setQueryData<NodeThread>(threadKey(nodeId), (current) => ({
    threadId: message.threadId,
    messages: [...(current?.messages ?? []).filter((item) => item.id !== message.id), message],
  }));
};

/**
 * 讨论的流式回复放在模块级 store：切换节点、切标签、跳到原文都不会中断生成。
 * 停止 = 中止请求；服务端保留已输出部分并标「未完成」，这里随后重新读取消息。
 */
export const useDiscussion = create<DiscussionState>((set, get) => {
  const patch = (nodeId: string, next: Partial<DiscussionStream>): void => set((state) => {
    const current = state.streams[nodeId];
    return current ? { streams: { ...state.streams, [nodeId]: { ...current, ...next } } } : {};
  });
  const clear = (nodeId: string): void => set((state) => {
    const streams = { ...state.streams };
    delete streams[nodeId];
    return { streams };
  });
  return {
    streams: {},
    send: async ({ nodeId, runId, body, onSaved }) => {
      const active = get().streams[nodeId];
      // 停止后的短暂回读完成前，不让旧流的清理覆盖下一轮。
      if (active && active.status !== 'error') return;
      const controller = new AbortController();
      set((state) => ({ streams: { ...state.streams, [nodeId]: { status: 'streaming', awaitingSave: !body.regenerate, thinking: false, text: '', model: '', error: null, controller } } }));
      let failed: { code: string; message: string } | null = null;
      try {
        await streamDiscussion(nodeId, body, (event) => {
          if (event.t === 'start') {
            patch(nodeId, { model: event.model, awaitingSave: false });
            if (event.userMessage) {
              append(nodeId, event.userMessage);
              onSaved?.();
            }
          } else if (event.t === 'thinking') {
            patch(nodeId, { thinking: true });
          } else if (event.t === 'delta') {
            const current = get().streams[nodeId];
            if (current) patch(nodeId, { text: current.text + event.text, thinking: false });
          } else if (event.t === 'done') {
            append(nodeId, event.message);
            patch(nodeId, { text: '' });
          } else if (event.t === 'error') {
            failed = { code: event.code, message: event.message };
          }
        }, controller.signal);
      } catch (error) {
        failed = error instanceof ApiError ? { code: error.code, message: error.message } : { code: 'NETWORK', message: '讨论连接中断' };
      }
      void queryClient.invalidateQueries({ queryKey: ['graph', runId] });
      if (controller.signal.aborted) {
        // 服务端在连接断开后才落库被停止的回复，稍等再读
        window.setTimeout(() => { void queryClient.invalidateQueries({ queryKey: threadKey(nodeId) }).then(() => clear(nodeId)); }, 350);
        return;
      }
      if (failed) patch(nodeId, { status: 'error', error: failed });
      else clear(nodeId);
    },
    stop: (nodeId) => {
      const current = get().streams[nodeId];
      if (!current || current.status !== 'streaming') return;
      patch(nodeId, { status: 'stopped' });
      current.controller.abort();
    },
    dismiss: clear,
  };
});
