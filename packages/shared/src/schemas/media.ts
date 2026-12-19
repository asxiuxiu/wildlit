import { z } from 'zod';

export const MediaKindSchema = z.enum(['image', 'video']);
export type MediaKind = z.infer<typeof MediaKindSchema>;
const argumentName = z.string().trim().max(80).regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/)
  .refine(key => !/^(?:__proto__|constructor|prototype)$/i.test(key));
const endpoint = z.string().trim().max(1024).url().refine(value => {
  try {
    const url = new URL(value);
    return /^https?:\/\/[^/]/i.test(value) && !/[?#\\\s]/.test(value) && !url.username && !url.password &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)));
  } catch { return false; }
});
const profile = z.object({
  id: z.string().uuid(), revision: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(80), kind: MediaKindSchema,
  protocol: z.enum(['openai','ark','mcp']), endpoint,
  model: z.string().trim().max(160), tool: z.string().trim().max(128).regex(/^[A-Za-z0-9_.-]*$/),
  promptKey: argumentName, modelKey: argumentName.optional(), firstKey: argumentName.optional(), lastKey: argumentName.optional(),
  sizeKey: argumentName.optional(), secondsKey: argumentName.optional(),
}).strict();
function validProfile(value: z.infer<typeof profile>) {
  if (value.protocol !== 'mcp') return !!value.model && (value.protocol !== 'ark' || value.kind === 'video');
  const keys = [value.promptKey, value.firstKey, value.lastKey, value.sizeKey, value.secondsKey, value.model ? value.modelKey ?? 'model' : undefined].filter(Boolean);
  return !!value.tool && new Set(keys).size === keys.length;
}
export const MediaProfileSchema = profile.extend({ hasKey:z.boolean() }).refine(validProfile);
export type MediaProfile = z.infer<typeof MediaProfileSchema>;
export const SaveMediaProfileSchema = profile.extend({
  apiKey: z.string().trim().min(1).max(4096).regex(/^[!-~]+$/).nullable().optional(),
}).refine(validProfile);
export type SaveMediaProfile = z.infer<typeof SaveMediaProfileSchema>;

export const MediaFrameSchema = z.union([
  z.object({ referenceId:z.string().uuid(),revision:z.number().int().positive() }).strict(),
  z.object({ assetId:z.string().uuid() }).strict(),
]);
export type MediaFrame = z.infer<typeof MediaFrameSchema>;
const request = z.object({
  profileId:z.string().uuid(), revision:z.number().int().positive(),
  // 本机创作历程专用，外部模型及 MCP 不接收分支名或想法标识。
  branch:z.string().trim().max(80).optional(),
  fromIdeas:z.array(z.string().uuid()).max(24).refine(ids => new Set(ids).size === ids.length).optional(),
  prompt:z.string().trim().min(1).max(12000),
  first:MediaFrameSchema.optional(), last:MediaFrameSchema.optional(),
  size:z.string().regex(/^[1-9]\d{0,4}[x:][1-9]\d{0,4}$/).optional(), seconds:z.number().int().min(1).max(120).optional(),
}).strict();
export const GenerateMediaSchema = request;
export type GenerateMedia = z.infer<typeof GenerateMediaSchema>;
export const MediaAssetSchema = request.extend({
  id:z.string().uuid(), topicId:z.string().uuid(), kind:MediaKindSchema,
  name:z.string(), model:z.string(), tool:z.string(), createdAt:z.string().datetime(),
  mime:z.enum(['image/png','image/jpeg','image/webp','video/mp4','video/webm']),
  bytes:z.number().int().positive(),
});
export type MediaAsset = z.infer<typeof MediaAssetSchema>;
