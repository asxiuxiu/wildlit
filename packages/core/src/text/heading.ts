export type HeadingKind = 'chapter' | 'volume' | 'special';

export interface HeadingMatch {
  kind: HeadingKind;
  /** 章节单位：章 / 回 / 节 */
  unit?: string;
  /** 编号的原文写法（阿拉伯或中文数字） */
  numberText?: string;
  /** 整行标题（去掉首尾空白） */
  title: string;
  /** 编号与标题之间没有分隔符，置信度略低 */
  loose: boolean;
}

const NUM = '(?:[0-9０-９]{1,5}|[零〇一二三四五六七八九十百千万两]{1,12})';
const CHAPTER_RE = new RegExp(`^第\\s*${NUM}\\s*([章回节])(\\s*[、．.:：·\\-—]?\\s*)(.*)$`);
const VOLUME_RE = new RegExp(`^第\\s*${NUM}\\s*([卷部])(\\s*[、．.:：·\\-—]?\\s*)(.*)$`);
const SPECIAL_RE = /^(序章|楔子|前言|序言|引子|后记|尾声|终章|番外篇|番外)(\s*[、．.:：·\-—]?\s*)(.*)$/;

const MAX_HEADING_LENGTH = 60;

/** 判定一行是否是章节 / 卷 / 特殊标题。正文段落以 U+3000 缩进，不会命中。 */
export function matchHeading(rawLine: string): HeadingMatch | null {
  if (/^\s/.test(rawLine)) return null;
  const line = rawLine.replace(/\s+$/, '');
  if (!line || line.length > MAX_HEADING_LENGTH) return null;

  const chapter = CHAPTER_RE.exec(line);
  if (chapter) {
    const [, unit, gap, title] = chapter;
    return {
      kind: 'chapter',
      unit,
      title: line,
      loose: (gap ?? '').length === 0 && (title ?? '').length > 0,
    };
  }

  const volume = VOLUME_RE.exec(line);
  if (volume) {
    const [, unit, gap, title] = volume;
    return {
      kind: 'volume',
      unit,
      title: line,
      loose: (gap ?? '').length === 0 && (title ?? '').length > 0,
    };
  }

  const special = SPECIAL_RE.exec(line);
  if (special) {
    return { kind: 'special', title: line, loose: false };
  }

  return null;
}
