import type { ZodType } from 'zod';
import {
  ToolNameSchema,
  ListChaptersInputSchema,
  ReadBlocksInputSchema,
  SearchBookInputSchema,
  CreateNodeInputSchema,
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
  list_chapters: '列出本书章节及字数。开始阅读前先调用，根据章节实际长度规划 read_blocks 的读取范围。',
  read_blocks: '按章节及相对段落序号读取原文。quote 必须逐字复制自这里返回的文本；maxChars 默认 12000。超范围时先调用 request_scope_expand。',
  search_book: '搜索原文以辅助定位。搜索命中不是分析依据，必须继续 read_blocks 阅读上下文后才能创建节点。',
  create_node: '用镜头规定的类型创建一个带逐字证据的节点。先阅读足够上下文，再填写该类型规定的 attrs；证据必须完整、不少于 12 字。',
  create_edge: '连接已创建的节点，from 和 to 使用 create_node 返回的 nodeId；关系类型必须属于当前镜头。',
  request_scope_expand: '申请读取额外章节。会暂停并等待用户决定，不能先读取范围外原文。',
  conclude: '只有在满足当前镜头的节点类型与数量要求、必要关系已创建后才调用，以一句话总结本次发现。',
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

export type ParsedToolInput = { ok: true; input: unknown } | { ok: false; error: { code: string; message: string } };

export function parseToolInput(name: string, rawArguments: string | undefined, input: unknown): ParsedToolInput {
  if (!ToolNameSchema.safeParse(name).success) return { ok: false, error: { code: 'UNKNOWN_TOOL', message: `未知工具：${name}` } };
  const schema = toolInputSchemas[name as keyof typeof toolInputSchemas];
  let value = input;
  if (rawArguments !== undefined) {
    try {
      value = JSON.parse(rawArguments || '{}');
    } catch {
      return { ok: false, error: { code: 'INVALID_JSON', message: '工具参数不是有效的 JSON，请修正后重试' } };
    }
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TOOL_INPUT',
        message: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; '),
      },
    };
  }
  return { ok: true, input: parsed.data };
}

export function isToolInputError(result: ParsedToolInput): result is { ok: false; error: { code: string; message: string } } {
  return !result.ok;
}
