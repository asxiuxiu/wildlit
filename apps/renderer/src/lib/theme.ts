import type { Paper, Theme, Typography } from '@inkframe/shared';

const PAPER: Record<Paper, { bg: string; text: string }> = {
  dark: { bg: '#141516', text: '#e6e7e9' },
  sepia: { bg: '#f0e6d2', text: '#2a2419' },
  light: { bg: '#ffffff', text: '#1b1d20' },
};

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

export function applyTypography(typography: Typography): void {
  const root = document.documentElement;
  root.style.setProperty('--reader-font-size', `${typography.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(typography.lineHeight));
  root.style.setProperty('--reader-width-chars', String(typography.widthChars));
  const paper = PAPER[typography.paper];
  root.style.setProperty('--reader-bg', paper.bg);
  root.style.setProperty('--reader-text', paper.text);
}

export const PAPER_LABELS: Record<Paper, string> = {
  dark: '深色',
  sepia: '米色',
  light: '白色',
};
