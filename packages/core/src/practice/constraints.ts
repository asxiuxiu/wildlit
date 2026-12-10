import type { ExerciseConstraints, FeedbackTarget, HardCheck } from '@inkframe/shared';
import { matchHeading } from '../text/heading';

/**
 * 机器校验（S5 §4.1）：只做能数清楚的事——字数、章节数、视角、字段完整、禁用捷径。
 * 不调用模型，不给分；每条都写明规则、实际值、要求值和位置。
 */

/** 产物按可定位的片段展开：字段或段落 */
export interface Segment {
  target: FeedbackTarget;
  label: string;
  text: string;
}

/** 字数：不计空白 */
export function countChars(text: string): number {
  return text.replace(/\s+/g, '').length;
}

export function totalChars(segments: Segment[]): number {
  return segments.reduce((sum, segment) => sum + countChars(segment.text), 0);
}

export function checkMaxChars(segments: Segment[], maxChars: number): HardCheck {
  const total = totalChars(segments);
  const longest = segments.reduce<Segment | null>((best, segment) => (!best || countChars(segment.text) > countChars(best.text) ? segment : best), null);
  return {
    id: 'maxChars',
    ok: total <= maxChars,
    rule: `总字数 ≤ ${maxChars} 字`,
    actual: `${total} 字`,
    required: `≤ ${maxChars} 字`,
    target: total > maxChars && longest ? longest.target : null,
  };
}

/** 禁用捷径：每个禁用词一条，命中时定位到第一处 */
export function checkForbidden(segments: Segment[], forbidden: string[]): HardCheck[] {
  return forbidden.map((term, index) => {
    const hits = segments.filter((segment) => segment.text.includes(term));
    return {
      id: `forbidden.${index}`,
      ok: hits.length === 0,
      rule: `不使用「${term}」`,
      actual: hits.length === 0 ? '未出现' : `出现在 ${hits.map((hit) => hit.label).join('、')}`,
      required: '不出现',
      target: hits[0]?.target ?? null,
    };
  });
}

/** 章节数：以「第 N 章」等标题段计；没有标题但有正文时算 1 章 */
export function countChapters(paragraphs: string[]): { count: number; headings: number[] } {
  const headings: number[] = [];
  paragraphs.forEach((text, index) => {
    const heading = matchHeading(text.trim());
    if (heading?.kind === 'chapter') headings.push(index);
  });
  if (headings.length > 0) return { count: headings.length, headings };
  return { count: paragraphs.some((text) => text.trim()) ? 1 : 0, headings };
}

export function checkChapterCount(paragraphs: string[], chapterCount: number): HardCheck {
  const { count, headings } = countChapters(paragraphs);
  const last = headings.at(-1);
  return {
    id: 'chapterCount',
    ok: count === chapterCount,
    rule: `${chapterCount} 章结构`,
    actual: `${count} 章`,
    required: `${chapterCount} 章（每章以「第 N 章」开头的一段为标题）`,
    target: count === chapterCount ? null : { kind: 'paragraph', index: last ?? 0 },
  };
}

const QUOTED = /「[^」]*」|“[^”]*”|『[^』]*』|"[^"]*"/g;

/**
 * 视角：只看叙述（去掉引号里的对白）里有没有「我」。
 * 第一人称要求叙述里出现「我」；第三人称要求叙述里不出现。其他写法不做机器判断，交给反馈的「需要你自己判断」。
 */
export function checkPov(segments: Segment[], pov: string): HardCheck | null {
  const first = /第一人称/.test(pov);
  const third = /第三人称/.test(pov);
  if (!first && !third) return null;
  const hits = segments.filter((segment) => segment.text.replace(QUOTED, '').includes('我'));
  const ok = first ? hits.length > 0 : hits.length === 0;
  return {
    id: 'pov',
    ok,
    rule: `视角：${pov}`,
    actual: hits.length === 0 ? '叙述中没有「我」' : `叙述中出现「我」：${hits.slice(0, 3).map((hit) => hit.label).join('、')}${hits.length > 3 ? ` 等 ${hits.length} 处` : ''}`,
    required: first ? '叙述用「我」' : '叙述不用「我」（对白除外）',
    target: ok ? null : (third ? hits[0]?.target : segments[0]?.target) ?? null,
  };
}

/** 各产物共用的限制项；产物自己的检查（如字段完整）由注册表补充 */
export function checkCommon(segments: Segment[], constraints: ExerciseConstraints, supported: ReadonlyArray<keyof ExerciseConstraints>): HardCheck[] {
  const checks: HardCheck[] = [];
  if (supported.includes('maxChars') && constraints.maxChars) checks.push(checkMaxChars(segments, constraints.maxChars));
  if (supported.includes('pov') && constraints.pov) {
    const pov = checkPov(segments, constraints.pov);
    if (pov) checks.push(pov);
  }
  if (supported.includes('forbidden') && constraints.forbidden?.length) checks.push(...checkForbidden(segments, constraints.forbidden));
  return checks;
}
