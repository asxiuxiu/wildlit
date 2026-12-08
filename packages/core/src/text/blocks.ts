import type { BlockDraft, BlockKind } from '../domain/block';
import { normalizeNewlines } from './charset';
import { matchHeading } from './heading';

export interface LineDraft {
  text: string;
  kind: BlockKind;
  heading: 'chapter' | 'volume' | 'special' | null;
  loose: boolean;
}

export interface BuiltText {
  /** 归一化、软折行合并之后的正文，与 blocks 的字面一一对应 */
  text: string;
  blocks: BlockDraft[];
}

export interface BuildOptions {
  /** 默认开启：不以 U+3000 / 全角标点开头、且上一行未句末结束的行并入上一段 */
  mergeSoftWraps?: boolean;
}

const CJK_PUNCT_START =
  /^[\u3000\u3001-\u303F\uFE30-\uFE4F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65“”‘’「」『』—…]/;

const SENTENCE_END = /[。！？…—"』」）】》〉.!?;；]$/;

export function startsWithIndentOrPunct(line: string): boolean {
  return CJK_PUNCT_START.test(line);
}

export function endsSentence(line: string): boolean {
  return SENTENCE_END.test(line);
}

export function classifyLines(rawText: string): LineDraft[] {
  return rawText.split('\n').map((text) => {
    if (text.trim() === '') {
      return { text, kind: 'blank' as const, heading: null, loose: false };
    }
    const heading = matchHeading(text);
    if (heading) {
      return {
        text,
        kind: 'heading' as const,
        heading: heading.kind,
        loose: heading.loose,
      };
    }
    return { text, kind: 'paragraph' as const, heading: null, loose: false };
  });
}

export function mergeSoftWraps(lines: LineDraft[]): LineDraft[] {
  const merged: LineDraft[] = [];
  for (const line of lines) {
    const prev = merged[merged.length - 1];
    const canMerge =
      prev !== undefined &&
      prev.kind === 'paragraph' &&
      line.kind === 'paragraph' &&
      !startsWithIndentOrPunct(line.text) &&
      !endsSentence(prev.text);
    if (canMerge) {
      prev.text += line.text;
      continue;
    }
    merged.push({ ...line });
  }
  return merged;
}

/**
 * 行分类 → 软折行合并 → 建 block。
 * block 首尾相接铺满 text：[offset, offset+length) 含行尾换行（最后一段除外）。
 */
export function buildBlocks(rawText: string, options: BuildOptions = {}): BuiltText {
  const lines = classifyLines(normalizeNewlines(rawText));
  const finalLines = options.mergeSoftWraps === false ? lines : mergeSoftWraps(lines);

  let text = '';
  const blocks: BlockDraft[] = [];
  let offset = 0;

  for (let i = 0; i < finalLines.length; i += 1) {
    const line = finalLines[i]!;
    const isLast = i === finalLines.length - 1;
    const length = line.text.length + (isLast ? 0 : 1);
    blocks.push({ id: i + 1, offset, length, kind: line.kind });
    text += line.text + (isLast ? '' : '\n');
    offset += length;
  }

  return { text, blocks };
}

export function countBlocks(blocks: BlockDraft[], kind: BlockKind): number {
  return blocks.filter((block) => block.kind === kind).length;
}
