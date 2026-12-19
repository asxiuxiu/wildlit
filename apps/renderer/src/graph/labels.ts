import type { NodeOrigin, NodeReview, NodeValidity, RunDepth, RunSelection, RunStatus } from '@inkframe/shared';

export const DEPTH_LABEL: Record<RunDepth, string> = { quick: '快速', deep: '深入' };
export const ANSWER_DEPTH_LABEL: Record<RunDepth, string> = { quick: '简答', deep: '详答' };

export function selectionPreview(selection: RunSelection): string {
  const chars = Array.from(selection.quote.replace(/\s+/g, ' '));
  return '「' + chars.slice(0, 24).join('') + (chars.length > 24 ? '…' : '') + '」';
}

export const REVIEW_LABEL: Record<NodeReview, string> = {
  draft: '草稿',
  discussing: '讨论中',
  needs_reread: '待重读',
  disputed: '有争议',
  confirmed: '已确认',
};

export const ORIGIN_LABEL: Record<NodeOrigin, string> = { ai: 'AI', user: '我' };

export const VALIDITY_LABEL: Record<NodeValidity, string> = { fresh: '有效', potentially_stale: '可能过期' };

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  queued: '排队中',
  running: '运行中',
  awaiting_scope: '等待确认',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

export const TOOL_LABEL: Record<string, string> = {
  list_chapters: '查看目录',
  read_blocks: '读取原文',
  search_book: '书内检索',
  create_node: '写卡片',
  create_edge: '连接关系',
  request_scope_expand: '申请扩大范围',
  conclude: '收尾总结',
};

export const MISMATCH_LABEL: Record<'unresolved' | 'text_mismatch' | 'block_missing', string> = {
  unresolved: '创建时没有定位成功，系统没有猜测位置。',
  text_mismatch: '记录的位置与当前原文不再逐字一致，可能是正文或偏移被改动。',
  block_missing: '记录的段落已不存在，可能是书被重新导入。',
};

export function stopReasonText(stopReason: string | null | undefined): string | null {
  if (!stopReason) return null;
  if (stopReason.startsWith('budget:')) {
    const what = stopReason.slice(7);
    return `达到${what === 'steps' ? '步数' : what === 'chars' ? '读取字数' : 'token'}上限`;
  }
  if (stopReason === 'user_cancelled') return '由你取消';
  return stopReason;
}

export function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour12: false });
}

export function shortDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
