import type { CreateEdgeInput, CreateEdgeOutput } from '@inkframe/shared';
import { isValidRelationType } from '@inkframe/core';
import type { ToolContext } from './context';

export function createEdge(ctx: ToolContext, input: CreateEdgeInput): CreateEdgeOutput {
  if (!isValidRelationType(input.type)) {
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
    return {
      ok: false,
      reason: 'unknown_node',
      hint: 'from 或 to 节点不存在',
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
