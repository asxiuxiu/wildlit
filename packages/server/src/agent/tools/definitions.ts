import type { ZodIssue, ZodType } from 'zod';
import type { RunDepth } from '@inkframe/shared';
import {
  ToolNameSchema,
  ListChaptersInputSchema,
  ReadBlocksInputSchema,
  SearchBookInputSchema,
  CreateNodeInputSchema,
  ReadingAnswerInputSchema,
  CreateEdgeInputSchema,
  RequestScopeExpandInputSchema,
  ConcludeInputSchema,
} from '@inkframe/shared';
import type { ToolDefinition } from '../../providers/chat';

export const toolInputSchemas = {
  list_chapters: ListChaptersInputSchema,
  read_blocks: ReadBlocksInputSchema,
  search_book: SearchBookInputSchema,
  create_node: CreateNodeInputSchema,
  create_edge: CreateEdgeInputSchema,
  request_scope_expand: RequestScopeExpandInputSchema,
  conclude: ConcludeInputSchema,
};

const DESCRIPTIONS = {
  list_chapters: '列出本书章节、字数与段数（paragraphs）。开始阅读前先调用，按段数规划 read_blocks。',
  read_blocks: '读原文。推荐 { chapter, from, to }：from/to 是章内段号，从 1 开始，最大为该章 paragraphs；省略 to 时读 100 段。返回里的 nextFrom 是续读的起点。也可用 { blockFrom, blockTo } 按返回的段落 id 连续读取。quote 必须逐字复制自返回的文本；maxChars 默认 12000。超范围时先调用 request_scope_expand。',
  search_book: '搜索原文以辅助定位。搜索命中不是分析依据，必须继续 read_blocks 阅读上下文后才能创建节点。',
  create_node: '用镜头规定的类型创建一个带逐字证据的节点。先阅读足够上下文，再填写该类型规定的 attrs；证据必须完整、不少于 12 字。',
  create_edge: '连接已创建的节点，from 和 to 使用 create_node 返回的 nodeId；关系类型必须属于当前镜头。',
  request_scope_expand: '申请读取额外章节。会暂停并等待用户决定，不能先读取范围外原文。',
  conclude: '满足当前镜头的节点类型与数量要求后调用，以一句话总结本次发现。没有直接依据时无需建立关系。',
};

interface SchemaDef {
  typeName: string;
  shape?: () => Record<string, ZodType>;
  innerType?: ZodType;
  type?: ZodType;
  values?: unknown[];
  options?: ZodType[];
  checks?: Array<{ kind: string; value?: unknown }>;
  description?: string;
}

function definitionOf(schema: ZodType): SchemaDef {
  return (schema as unknown as { _def: SchemaDef })._def;
}

function fieldJsonSchema(schema: ZodType): Record<string, unknown> {
  const def = definitionOf(schema);
  let result: Record<string, unknown>;
  switch (def.typeName) {
    case 'ZodString':
      result = { type: 'string' };
      break;
    case 'ZodNumber':
      result = { type: 'integer' };
      break;
    case 'ZodBoolean':
      result = { type: 'boolean' };
      break;
    case 'ZodEnum':
      result = { type: 'string', enum: def.values };
      break;
    case 'ZodArray':
      result = { type: 'array', items: fieldJsonSchema(def.type!) };
      break;
    case 'ZodOptional':
      return fieldJsonSchema(def.innerType!);
    case 'ZodUnion':
      result = {
        type: 'object',
        properties: Object.assign({}, ...def.options!.map((option) => {
          const properties = fieldJsonSchema(option).properties;
          return properties && typeof properties === 'object' ? properties : {};
        })),
        additionalProperties: false,
      };
      break;
    case 'ZodRecord':
      result = { type: 'object', additionalProperties: true };
      break;
    case 'ZodObject': {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
  for (const [key, value] of Object.entries(def.shape?.() ?? {})) {
        const fieldDef = definitionOf(value);
        if (fieldDef.typeName !== 'ZodOptional') required.push(key);
        properties[key] = fieldJsonSchema(value);
      }
      result = { type: 'object', properties, required, additionalProperties: false };
      break;
    }
    default:
      result = {};
  }
  for (const check of def.checks ?? []) {
    if (check.kind === 'min') {
      if (def.typeName === 'ZodString') result.minLength = check.value;
      else if (def.typeName === 'ZodNumber') result.minimum = check.value;
      else result.minItems = check.value;
    }
    if (check.kind === 'max') {
      if (def.typeName === 'ZodString') result.maxLength = check.value;
      else if (def.typeName === 'ZodNumber') result.maximum = check.value;
      else result.maxItems = check.value;
    }
  }
  if (def.description) result.description = def.description;
  return result;
}

export const toolDefinitions: ToolDefinition[] = Object.entries(toolInputSchemas).map(([name, schema]) => ({
  name,
  description: DESCRIPTIONS[name as keyof typeof DESCRIPTIONS],
  inputSchema: fieldJsonSchema(schema),
}));

export function answerToolDefinitions(depth: RunDepth): ToolDefinition[] {
  const tools = [
    { name: 'read_blocks', description: '按 chapter 章序号读取原文，默认从章首读 100 段。用 nextFrom 作为下一次的 from 续读。', inputSchema: fieldJsonSchema(ReadBlocksInputSchema) },
    { name: 'create_node', description: '一次保存完整回答。title 是直接回答问题的第一句话，必要时才用 summary 补充新信息。evidence 是能核对的原文引句。', inputSchema: fieldJsonSchema(ReadingAnswerInputSchema) },
    { name: 'conclude', description: '回答保存成功后，用一句话概括答案并结束。', inputSchema: fieldJsonSchema(ConcludeInputSchema) },
  ];
  if (depth === 'deep') tools.push({ name: 'request_scope_expand', description: DESCRIPTIONS.request_scope_expand, inputSchema: fieldJsonSchema(RequestScopeExpandInputSchema) });
  return tools;
}

export type ParsedToolInput = { ok: true; input: unknown } | { ok: false; error: { code: string; message: string } };

/** 把参数校验错误写成模型能照着改的中文说明 */
function explainIssue(issue: ZodIssue, value: unknown): string {
  const path = issue.path.join('.') || 'input';
  if (issue.code === 'too_small' && issue.type === 'string' && issue.path.at(-1) === 'quote') {
    const quote = issue.path.reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string | number, unknown>)[key] : undefined), value);
    const length = typeof quote === 'string' ? quote.length : 0;
    return `${path} 只有 ${length} 字，证据至少 ${String(issue.minimum)} 字：把这句连同相邻的句子一起逐字复制，不要截短`;
  }
  if (issue.code === 'invalid_type' && issue.received === 'undefined') return `缺少必填字段 ${path}`;
  return `${path}: ${issue.message}`;
}

export function parseToolInput(name: string, rawArguments: string | undefined, input: unknown, answering = false): ParsedToolInput {
  if (!ToolNameSchema.safeParse(name).success) return { ok: false, error: { code: 'UNKNOWN_TOOL', message: `未知工具：${name}` } };
  const saveAnswer = answering && name === 'create_node';
  const schema = saveAnswer ? ReadingAnswerInputSchema : toolInputSchemas[name as keyof typeof toolInputSchemas];
  let value = input;
  if (rawArguments !== undefined) {
    try {
      value = JSON.parse(rawArguments || '{}');
    } catch {
      return { ok: false, error: { code: 'INVALID_JSON', message: '工具参数不是有效的 JSON，可能是输出过长被截断。只重发这一个调用，并缩短文字，证据每条一句' } };
    }
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success && value && typeof value === 'object' && Object.keys(value).length === 0) {
    return { ok: false, error: { code: 'INVALID_TOOL_INPUT', message: '参数为空，可能是一次回复里的调用太多被截断。只重发这一个调用，并减少每次回复的调用数' } };
  }
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TOOL_INPUT',
        message: parsed.error.issues.map((issue) => explainIssue(issue, value)).join('；'),
      },
    };
  }
  return { ok: true, input: saveAnswer ? { summary: '', ...parsed.data, type: 'finding', attrs: {} } : parsed.data };
}

export function isToolInputError(result: ParsedToolInput): result is { ok: false; error: { code: string; message: string } } {
  return !result.ok;
}
