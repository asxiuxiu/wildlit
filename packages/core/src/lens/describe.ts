import type { ZodType } from 'zod';

interface Def {
  typeName: string;
  shape?: () => Record<string, ZodType>;
  type?: ZodType;
  values?: string[];
  innerType?: ZodType;
}

const defOf = (schema: ZodType): Def => (schema as unknown as { _def: Def })._def;

/** 把 attrs 的 zod schema 写成给模型看的一行字段说明，例如 `{ mode: "危机切入"|"谜题", skipped: string[] }` */
export function describeSchema(schema: ZodType): string {
  const def = defOf(schema);
  switch (def.typeName) {
    case 'ZodString': return 'string';
    case 'ZodNumber': return 'integer';
    case 'ZodBoolean': return 'boolean';
    case 'ZodEnum': return (def.values ?? []).map((value) => JSON.stringify(value)).join('|');
    case 'ZodArray': return `${describeSchema(def.type!)}[]`;
    case 'ZodOptional': return `${describeSchema(def.innerType!)}（可选）`;
    case 'ZodObject': return `{ ${Object.entries(def.shape?.() ?? {}).map(([key, value]) => `${key}: ${describeSchema(value)}`).join(', ')} }`;
    default: return 'unknown';
  }
}
