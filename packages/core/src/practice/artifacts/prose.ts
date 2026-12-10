import { ProseContentSchema, type HardCheck, type ProseContent } from '@inkframe/shared';
import { checkChapterCount } from '../constraints';
import { compareParagraphs } from '../compare';
import type { ArtifactDef } from './types';

/** 正文：段落数组，段号 §n 是下标 + 1（PRAC-040） */
export const proseArtifact: ArtifactDef<ProseContent> = {
  kind: 'prose',
  label: '正文',
  schema: ProseContentSchema,
  empty: () => ({ paragraphs: [''] }),
  isEmpty: (content) => content.paragraphs.every((paragraph) => paragraph === ''),
  constraints: ['chapterCount', 'maxChars', 'pov', 'forbidden'],
  segments: (content) => content.paragraphs.map((text, index) => ({ target: { kind: 'paragraph', index }, label: `§${index + 1}`, text })),
  check: (content, spec) => {
    const written = content.paragraphs.filter((paragraph) => paragraph.trim()).length;
    const checks: HardCheck[] = [{
      id: 'nonEmpty',
      ok: written > 0,
      rule: '至少写一段',
      actual: `${written} 段有内容`,
      required: '≥ 1 段',
      target: written > 0 ? null : { kind: 'paragraph', index: 0 },
    }];
    if (spec.constraints.chapterCount) checks.push(checkChapterCount(content.paragraphs, spec.constraints.chapterCount));
    return checks;
  },
  compare: (left, right) => compareParagraphs(left.paragraphs, right.paragraphs),
};
