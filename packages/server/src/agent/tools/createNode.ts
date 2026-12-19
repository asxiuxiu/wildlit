import type { CreateNodeInput, CreateNodeOutput } from '@inkframe/shared';
import { describeSchema, locateQuote, isValidNodeType, getNodeType, LensSpecSchema } from '@inkframe/core';
import { blockTextOf } from '@inkframe/core';
import type { ToolContext } from './context';

export function createNode(ctx: ToolContext, input: CreateNodeInput): CreateNodeOutput {
  if (!isValidNodeType(input.type)) {
    return {
      ok: false,
      reason: 'invalid_node_type',
      hint: `节点类型 "${input.type}" 不在镜头白名单内`,
    };
  }

  const nodeType = getNodeType(input.type)!;
  const attrsResult = nodeType.attrsSchema.safeParse(input.attrs);
  if (!attrsResult.success) {
    return {
      ok: false,
      reason: 'invalid_attrs',
      hint: `${input.type} 的 attrs 必须是 ${describeSchema(nodeType.attrsSchema)}。问题：${attrsResult.error.issues.map((issue) => `${issue.path.join('.') || 'attrs'} ${issue.message}`).join('；')}。你给的字段：${Object.keys(input.attrs ?? {}).join('、') || '无'}`,
    };
  }

  if (input.title.length < 2 || input.title.length > 40) {
    return {
      ok: false,
      reason: 'invalid_title',
      hint: 'title 长度必须在 2-40 字之间',
    };
  }

  if ((!nodeType.askedByReader && input.summary.length < 10) || input.summary.length > 600) {
    return {
      ok: false,
      reason: 'invalid_summary',
      hint: nodeType.askedByReader ? '补充说明最多 600 字' : 'summary 长度必须在 10-600 字之间',
    };
  }

  const run = ctx.repos.runs.get(ctx.runId);
  if (!run) return { ok: false, reason: 'run_not_found', hint: '运行不存在' };
  const lens = ctx.repos.lens.get(run.lensId);
  if (!lens) return { ok: false, reason: 'lens_not_found', hint: '镜头不存在' };
  const spec = LensSpecSchema.parse(JSON.parse(lens.spec));
  if (!spec.nodeTypes.includes(input.type)) {
    return { ok: false, reason: 'invalid_node_type', hint: '该节点类型不属于当前镜头' };
  }
  if (nodeType.askedByReader && ctx.repos.nodes.listByRun(ctx.runId).length) {
    return { ok: false, reason: 'already_answered', hint: '回答已保存，请直接调用 conclude 结束。' };
  }
  if (spec.evidencePolicy === 'required' && input.evidence.length === 0) {
    return {
      ok: false,
      reason: 'evidence_required',
      hint: '该镜头要求每个节点至少有一条证据',
    };
  }

  if (input.evidence.length === 0) return { ok: false, reason: 'evidence_required', hint: '请提供原文证据' };

  const text = ctx.repos.contents.getText(ctx.bookId);
  if (!text) throw new Error('正文缺失');

  const allBlocks = ctx.repos.blocks.offsets(ctx.bookId);
  const blockTexts = allBlocks.filter((block) => ctx.allowedBlocks.has(block.id)).map((block) => ({
    id: block.id,
    text: blockTextOf(text, block),
    kind: block.kind,
  }));

  const locatedEvidence: Array<{
    index: number;
    status: 'resolved' | 'unresolved';
    blockId?: number;
    charStart?: number;
    charEnd?: number;
    quote?: string;
    locatedBy?: string;
  }> = [];

  for (let i = 0; i < input.evidence.length; i += 1) {
    const ev = input.evidence[i]!;
    if (ev.quote.length < 12) {
      return {
        ok: false,
        reason: 'quote_too_short',
        index: i,
        quote: ev.quote,
        hint: '引文长度必须不少于 12 字',
      };
    }

    const located = locateQuote(blockTexts, ev.quote, ev.nearBlock);
    const repeated = located.status === 'unresolved' && located.candidates > 1;
    if (repeated && ev.nearBlock !== undefined) {
      const near = blockTexts.find((block) => block.id === ev.nearBlock);
      const exact = near?.text.indexOf(ev.quote) ?? -1;
      if (near && exact !== -1) {
        if (ctx.readBlocks && !ctx.readBlocks.has(near.id)) {
          return { ok: false, reason: 'evidence_not_read', index: i, quote: ev.quote, hint: '必须先用 read_blocks 阅读证据所在的段落，再创建节点' };
        }
        locatedEvidence.push({
          index: i, status: 'resolved', blockId: near.id, charStart: exact,
          charEnd: exact + ev.quote.length, quote: ev.quote, locatedBy: 'exact',
        });
        continue;
      }
    }
    if (located.status === 'unresolved') {
      return {
        ok: false,
        reason: 'unresolved_evidence',
        index: i,
        quote: ev.quote,
        hint: '该引文未在原文中找到，请逐字复制原文，不要改写或省略',
      };
    }

    if (!ctx.allowedBlocks.has(located.blockStart)) {
      return {
        ok: false,
        reason: 'evidence_out_of_scope',
        index: i,
        quote: ev.quote,
        hint: '证据位置不在允许范围内，请先申请扩大范围',
      };
    }

    if (ctx.readBlocks && !ctx.readBlocks.has(located.blockStart)) {
      return {
        ok: false,
        reason: 'evidence_not_read',
        index: i,
        quote: ev.quote,
        hint: '必须先用 read_blocks 阅读证据所在的段落，再创建节点',
      };
    }

    locatedEvidence.push({
      index: i,
      status: 'resolved',
      blockId: located.blockStart,
      charStart: located.charStart,
      charEnd: located.charEnd,
      quote: located.quote,
      locatedBy: located.locatedBy,
    });
  }

  if (input.type === 'language_example') {
    const term = attrsResult.data.term as string;
    if (input.title.trim() !== term || !locatedEvidence.some((item) => item.quote?.includes(term))) {
      return { ok: false, reason: 'invalid_attrs', hint: '语料标题必须与 term 相同，且至少一条已定位的原文证据包含该词。' };
    }
  }

  const node = ctx.repos.nodes.insert({
    runId: ctx.runId,
    bookId: ctx.bookId,
    type: input.type,
    title: input.title,
    summary: input.summary,
    attrs: JSON.stringify(input.attrs),
  });

  for (const ev of locatedEvidence) {
    ctx.repos.evidence.insert({
      nodeId: node.id,
      blockId: ev.blockId!,
      charStart: ev.charStart!,
      charEnd: ev.charEnd!,
      quote: ev.quote!,
      status: 'resolved',
      locatedBy: ev.locatedBy as 'exact' | 'near' | 'scan',
    });
  }

  return {
    ok: true,
    nodeId: node.id,
    evidence: locatedEvidence.map((ev) => ({
      index: ev.index,
      status: ev.status,
    })),
  };
}
