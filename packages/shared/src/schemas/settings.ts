import { z } from 'zod';

export const PaperSchema = z.enum(['dark', 'sepia', 'light']);
export type Paper = z.infer<typeof PaperSchema>;

export const ThemeSchema = z.enum(['dark', 'light']);
export type Theme = z.infer<typeof ThemeSchema>;

export const TypographySchema = z.object({
  fontSize: z.number().min(15).max(22),
  lineHeight: z.number().min(1.6).max(2.0),
  widthChars: z.number().int().min(32).max(46),
  paper: PaperSchema,
});
export type Typography = z.infer<typeof TypographySchema>;

export const DEFAULT_TYPOGRAPHY: Typography = {
  fontSize: 18,
  lineHeight: 1.8,
  widthChars: 46,
  paper: 'dark',
};

export const SettingsSchema = z.object({
  typography: TypographySchema,
  theme: ThemeSchema,
});
export type Settings = z.infer<typeof SettingsSchema>;

export const SettingsPatchSchema = z.object({
  typography: TypographySchema.partial().optional(),
  theme: ThemeSchema.optional(),
});
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export const ReadPositionUpdateSchema = z.object({
  chapterOrdinal: z.number().int().positive(),
  blockId: z.number().int(),
  offsetInBlock: z.number().int().nonnegative(),
});
export type ReadPositionUpdate = z.infer<typeof ReadPositionUpdateSchema>;

export const SearchHitSchema = z.object({
  blockId: z.number().int(),
  chapterOrdinal: z.number().int(),
  chapterTitle: z.string(),
  excerpt: z.string(),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

