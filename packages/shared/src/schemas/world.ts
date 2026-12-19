import { z } from 'zod';

export const CreateWorldSchema = z.object({
  title: z.string().trim().min(1).max(100),
  premise: z.string().trim().min(1).max(6000).optional(),
}).strict();
export type CreateWorld = z.infer<typeof CreateWorldSchema>;

// 保留人可读的画布正文。续行缩进，避免把正文里的字段名误读成新字段。
export function worldNoteBody(name:string, fields:readonly (readonly [string,string | undefined])[]) {
  const lines = fields.flatMap(([label,value]) => value ? [label + '　' + value.replaceAll('\n','\n　')] : []);
  return lines.length ? ['【' + name + '】',...lines].join('\n') : '';
}
