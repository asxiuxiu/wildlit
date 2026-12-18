import type { Appearance, Theme, Typography } from '@inkframe/shared';

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (root.dataset.mode !== theme) window.inkframe?.setTitleTheme?.(theme);
  root.dataset.theme = theme;
  root.dataset.mode = theme;
  root.dataset.companion = 'mochi';
  root.dataset.ambience = 'quiet';
}

export function applyTypography(typography: Typography): void {
  const root = document.documentElement;
  root.style.setProperty('--reader-font-size', `${typography.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(typography.lineHeight));
  root.style.setProperty('--reader-width-chars', String(typography.widthChars));
  root.dataset.paper = typography.paper ?? 'auto';
}

/** 外观：密度与减少动效只写根元素语义属性，不重挂载工作台（交互契约 §7.1） */
export function applyAppearance(appearance: Appearance | undefined): void {
  const root = document.documentElement;
  root.dataset.density = appearance?.density ?? 'comfortable';
  const reduce = appearance?.reduceMotion ?? 'system';
  root.dataset.motion = reduce === 'system' ? (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduce' : 'full') : reduce;
}
