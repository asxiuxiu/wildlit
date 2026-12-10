import { z } from 'zod';

export const ThemeSchema = z.enum(['dark', 'light']);
export type Theme = z.infer<typeof ThemeSchema>;

/** 阅读纸张色独立于工作台明暗（交互契约 §4.3）：auto 跟随明暗 */
export const PaperSchema = z.enum(['auto', 'white', 'cream', 'dark']);
export type Paper = z.infer<typeof PaperSchema>;

export const TypographySchema = z.object({
  fontSize: z.number().min(15).max(22),
  lineHeight: z.number().min(1.6).max(2.0),
  widthChars: z.number().int().min(32).max(46),
  paper: PaperSchema.optional(),
});
export type Typography = z.infer<typeof TypographySchema>;

export const DEFAULT_TYPOGRAPHY: Typography = {
  fontSize: 18,
  lineHeight: 1.8,
  widthChars: 46,
};

/** 外观（S8 §5）：密度、减少动效；system 跟随系统偏好 */
export const AppearanceSchema = z.object({
  density: z.enum(['comfortable', 'compact']),
  reduceMotion: z.enum(['system', 'reduce', 'full']),
});
export type Appearance = z.infer<typeof AppearanceSchema>;
export const DEFAULT_APPEARANCE: Appearance = { density: 'comfortable', reduceMotion: 'system' };

export const SettingsSchema = z.object({
  typography: TypographySchema,
  theme: ThemeSchema,
  appearance: AppearanceSchema.optional(),
  /** 诊断日志开关（S8 §4）：默认开，只记事件、错误码、耗时与计数 */
  diagnostics: z.boolean().optional(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const SettingsPatchSchema = z.object({
  typography: TypographySchema.partial().optional(),
  theme: ThemeSchema.optional(),
  appearance: AppearanceSchema.partial().optional(),
  diagnostics: z.boolean().optional(),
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

