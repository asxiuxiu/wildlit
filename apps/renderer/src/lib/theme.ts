import type { Paper, Theme, Typography } from '@inkframe/shared';

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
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
  root.dataset.readerPaper = typography.paper;
}

export const PAPER_LABELS: Record<Paper, string> = {
  dark: '深色',
  sepia: '米色',
  light: '白色',
};
