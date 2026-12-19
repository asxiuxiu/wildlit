import { z } from 'zod';

export const STUDIO_REFERENCE_LIMIT = 16;
export const STUDIO_IMAGE_LIMIT = 1024 * 1024;
export const ReferenceLinkSchema = z.string().trim().max(2048).refine(value => {
  if (!value) return true;
  if (!/^https:\/\/[^/]/i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch { return false; }
});
export const ReferenceImageSchema = z.string().max(STUDIO_IMAGE_LIMIT).regex(/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+={0,2}$/);
export const StudioReferenceSchema = z.object({
  createdAt: z.string().datetime().optional(),
  id: z.string().uuid(), revision: z.number().int().nonnegative(),
  link: ReferenceLinkSchema, image: ReferenceImageSchema.optional(),
  keep: z.string().trim().max(800), avoid: z.string().trim().max(800),
}).strict().refine(item => item.link || item.image);
export type StudioReference = z.infer<typeof StudioReferenceSchema>;

export const InspectReferencesSchema = z.object({
  sourceId:z.string().min(1), modelId:z.string().min(1), origin:z.string().min(1),
  question:z.string().trim().min(1).max(1000),
  images:z.array(z.object({ id:z.string().uuid(), revision:z.number().int().positive() }).strict())
    .min(1).max(2).refine(items => new Set(items.map(item => item.id)).size === items.length),
}).strict();
export type InspectReferences = z.infer<typeof InspectReferencesSchema>;
