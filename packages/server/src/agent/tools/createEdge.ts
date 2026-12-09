import type { CreateEdgeInput, CreateEdgeOutput } from '@inkframe/shared';
import { getRelationType, isValidRelationType } from '@inkframe/core';
import type { ToolContext } from './context';

export function createEdge(ctx: ToolContext, input: CreateEdgeInput): CreateEdgeOutput {
  // 结构关系（包含）只由用户添加，不在拆书镜头的白名单里
  if (!isValidRelationType(input.type) || getRelationType(input.type)?.structural) {
    return {
      ok: false,
      reason: 'invalid_relation_type',
      hint: `关系类型 "${input.type}" 不在镜头白名单内`,
    };
  }

  if (input.from === input.to) {
    return {
      ok: false,
      reason: 'invalid_edge',
      hint: '不允许自环',
    };
  }

  const fromNode = ctx.repos.nodes.get(input.from);
  const toNode = ctx.repos.nodes.get(input.to);

  if (!fromNode || !toNode) {
    const known = ctx.repos.nodes.listByRun(ctx.runId).map((node) => `${node.id}（${node.title.slice(0, 12)}）`).join('、');
    return {
      ok: false,
      reason: 'unknown_node',
      hint: `${!fromNode ? `from=${input.from}` : `to=${input.to}`} 不是本次运行的节点 id。可用的 id：${known || '尚无节点'}`,
    };
  }

  const existing = ctx.repos.edges.findDuplicate(input.from, input.to, input.type);
  if (existing) {
    return {
      ok: true,
      edgeId: existing.id,
      duplicate: true,
    };
  }

  // 每对节点只保留一条关系：同一对再连一条（换类型或反方向）只会让图自相矛盾
  const between = ctx.repos.edges.findBetween(input.from, input.to);
  if (between) {
    return {
      ok: false,
      reason: 'pair_exists',
      hint: `这两个节点之间已有关系 ${between.type}（${between.fromNode} → ${between.toNode}）。每对节点只保留最能说明问题的一条，不要再连。`,
    };
  }

  const edge = ctx.repos.edges.insert({
    runId: ctx.runId,
    bookId: ctx.bookId,
    fromNode: input.from,
    toNode: input.to,
    type: input.type,
    note: input.note,
  });

  return {
    ok: true,
    edgeId: edge.id,
  };
}
