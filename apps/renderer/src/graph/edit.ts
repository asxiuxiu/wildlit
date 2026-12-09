import type { GraphNode, PatchNodeRequest, RunGraphResponse, StaleWriteDetail } from '@inkframe/shared';
import { api, ApiError } from '../lib/api';
import { queryClient } from '../lib/queryClient';

/** 编辑后刷新：先把返回的节点放进缓存（不闪），再让图、修订、讨论各自重新读取 */
export function refreshNode(runId: string, node?: GraphNode): void {
  if (node) {
    queryClient.setQueryData<RunGraphResponse>(['graph', runId], (graph) => graph ? { ...graph, nodes: graph.nodes.map((item) => (item.id === node.id ? node : item)) } : graph);
  }
  void queryClient.invalidateQueries({ queryKey: ['graph', runId] });
  if (node) void queryClient.invalidateQueries({ queryKey: ['revisions', node.id] });
}

export type SaveResult = { ok: true; node: GraphNode } | { ok: false; conflict: GraphNode };

/** PATCH 带乐观锁；409 时返回服务端当前版本，由界面让用户选择，不自动合并（S4 §4.3） */
export async function saveNode(node: GraphNode, patch: PatchNodeRequest, baseUpdatedAt = node.updatedAt): Promise<SaveResult> {
  try {
    const result = await api.patchNode(node.id, patch, baseUpdatedAt);
    refreshNode(node.runId, result.node);
    return { ok: true, node: result.node };
  } catch (error) {
    if (error instanceof ApiError && error.code === 'STALE_WRITE') {
      const current = (error.detail as StaleWriteDetail | undefined)?.current;
      if (current) {
        refreshNode(node.runId, current);
        return { ok: false, conflict: current };
      }
    }
    throw error;
  }
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return `${error.message}（${error.code}）`;
  return error instanceof Error ? error.message : String(error);
}
