import type { ChapterRow, RunGraphResponse } from '@inkframe/shared';
import type { InflightCall } from '../graph/live';
import { TOOL_LABEL } from '../graph/labels';

export interface ToolCallRecord {
  id: string;
  seq: number;
  tool: string;
  args: unknown;
  result: unknown;
  ok: boolean;
  error: string | null;
  durationMs: number | null;
  at: string;
}

export type ChipTone = 'ok' | 'warn' | 'danger' | 'muted' | 'accent';

export interface TimelineRow {
  key: string;
  seq: number;
  at: string | null;
  tool: string;
  toolLabel: string;
  summary: string;
  chip: { text: string; tone: ChipTone } | null;
  running: boolean;
  failed: boolean;
  /** 读取类调用的原文位置，可跳 */
  target?: { chapterOrdinal: number; blockId: number };
  /** 创建出的节点（RUN-009 反查） */
  nodeId?: string;
  reason?: string;
  record?: ToolCallRecord;
}

type Args = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
}

export function buildTimeline(calls: ToolCallRecord[], inflight: InflightCall[], graph: RunGraphResponse | undefined, chapters: ChapterRow[], asking = false): TimelineRow[] {
  const titles = new Map((graph?.nodes ?? []).map((node) => [node.id, node.title]));
  const edges = new Map((graph?.edges ?? []).map((edge) => [edge.id, edge]));
  const chapterByOrdinal = new Map(chapters.map((chapter) => [chapter.ordinal, chapter]));
  const rows = calls.map((call): TimelineRow => {
    const args = (call.args ?? {}) as Args;
    const result = (call.result ?? {}) as Args;
    const base = { key: call.id, seq: call.seq, at: call.at, tool: call.tool, toolLabel: TOOL_LABEL[call.tool] ?? call.tool, running: false, failed: !call.ok, record: call, reason: call.ok ? undefined : call.error ?? undefined };
    switch (call.tool) {
      case 'read_blocks': {
        const chapter = typeof args.chapter === 'number' ? chapterByOrdinal.get(args.chapter) : undefined;
        const from = typeof args.from === 'number' ? args.from : 1;
        const list = Array.isArray(result.blocks) ? (result.blocks as Array<{ chapter?: number }>) : [];
        const blocks = list.length;
        // 早期记录没有保存参数时，按真实返回的段落所在章描述
        const readChapter = list.find((block) => typeof block.chapter === 'number')?.chapter;
        // 优先用工具返回的实际范围；旧记录与失败调用退回到参数
        const readFrom = typeof result.from === 'number' ? result.from : Math.max(1, from);
        const readTo = typeof result.to === 'number' ? result.to : typeof args.to === 'number' ? args.to : null;
        const actual = typeof result.chapter === 'number' ? chapterByOrdinal.get(result.chapter) : chapter;
        const summary = actual
          ? `第 ${actual.ordinal} 章 §${readFrom}${readTo !== null ? `–§${readTo}` : ' 起'}`
          : args.blockFrom !== undefined ? `段 ${str(args.blockFrom)}–${str(args.blockTo)}` : readChapter ? `第 ${readChapter} 章 · ${blocks} 段` : '读取原文';
        const failure = (call.error ?? '').includes('不在允许范围') ? '越界' : '未读取';
        const chip = call.ok
          ? { text: blocks === 0 ? '读到 0 段' : `${blocks} 段 · ${Number(result.chars ?? 0).toLocaleString('zh-CN')} 字`, tone: blocks === 0 ? 'warn' as const : 'muted' as const }
          : { text: failure, tone: 'danger' as const };
        return { ...base, summary, chip, ...(actual && call.ok && blocks > 0 ? { target: { chapterOrdinal: actual.ordinal, blockId: actual.startBlock + readFrom - 1 } } : {}) };
      }
      case 'create_node': {
        const nodeId = typeof result.nodeId === 'string' ? result.nodeId : undefined;
        if (asking) return { ...base, toolLabel: '回答问题', summary: str(args.title) || call.error || '回答', chip: call.ok ? { text: '已保存', tone: 'ok' } : { text: '未保存', tone: 'danger' }, ...(nodeId ? { nodeId } : {}) };
        return { ...base, summary: str(args.title) || (nodeId ? titles.get(nodeId) : undefined) || (call.ok ? '卡片' : call.error ?? '卡片'), chip: call.ok ? { text: '+1 卡片', tone: 'ok' } : { text: '未创建', tone: 'danger' }, ...(nodeId ? { nodeId } : {}) };
      }
      case 'create_edge': {
        const edge = typeof result.edgeId === 'string' ? edges.get(result.edgeId) : undefined;
        const from = str(args.from) || edge?.from || '';
        const to = str(args.to) || edge?.to || '';
        const summary = from || to ? `${titles.get(from) ?? '卡片'} → ${titles.get(to) ?? '卡片'}${edge ? ` · ${edge.typeLabel}` : ''}` : call.error ?? '连接关系';
        return { ...base, summary, chip: call.ok ? { text: result.duplicate ? '已存在' : '+1 关系', tone: result.duplicate ? 'muted' : 'ok' } : { text: '未连接', tone: 'danger' } };
      }
      case 'search_book':
        return { ...base, summary: `「${str(args.query)}」`, chip: call.ok ? { text: `${Array.isArray(result.hits) ? result.hits.length : 0} 处`, tone: 'muted' } : { text: '失败', tone: 'danger' } };
      case 'request_scope_expand':
        return { ...base, summary: `第 ${Array.isArray(args.chapters) ? args.chapters.join('、') : ''} 章 · ${str(args.reason)}`, chip: call.ok ? { text: '已允许', tone: 'ok' } : { text: '未允许', tone: 'warn' }, failed: false };
      case 'conclude':
        return { ...base, summary: str(args.summary), chip: call.ok ? { text: '完成', tone: 'ok' } : { text: '被退回', tone: 'warn' }, failed: false };
      default:
        return { ...base, summary: call.tool, chip: call.ok ? null : { text: '失败', tone: 'danger' } };
    }
  });
  const pending = inflight.map((call): TimelineRow => {
    const args = (call.args ?? {}) as Args;
    return {
      key: `inflight:${call.callId}`,
      seq: Number.MAX_SAFE_INTEGER,
      at: null,
      tool: call.tool,
      toolLabel: asking && call.tool === 'create_node' ? '回答问题' : TOOL_LABEL[call.tool] ?? call.tool,
      summary: call.tool === 'create_node' ? str(args.title) : call.tool === 'read_blocks' && typeof args.chapter === 'number' ? `第 ${args.chapter} 章 §${str(args.from)}–§${str(args.to)}` : '',
      chip: { text: '进行中', tone: 'accent' },
      running: true,
      failed: false,
    };
  });
  return [...rows.sort((a, b) => a.seq - b.seq), ...pending];
}

/** 已读段落数：只统计成功的 read_blocks 返回的不同段落（真实工具结果，不是估算） */
export function readStats(calls: ToolCallRecord[]): { paragraphs: number; lastChapter: number | null } {
  const ids = new Set<number>();
  let lastChapter: number | null = null;
  for (const call of calls) {
    if (call.tool !== 'read_blocks' || !call.ok) continue;
    const result = call.result as { blocks?: Array<{ id: number; chapter?: number }> } | null;
    for (const block of result?.blocks ?? []) {
      ids.add(block.id);
      if (typeof block.chapter === 'number') lastChapter = block.chapter;
    }
  }
  return { paragraphs: ids.size, lastChapter };
}
