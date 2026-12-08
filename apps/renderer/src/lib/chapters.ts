/**
 * 导入预览里的章节编辑。只是候选区间的本地推演；
 * 权威实现是 core 的 splitChapter / mergeChapters / renameChapter，
 * 提交与重切时由服务端再次校验区间连续覆盖。
 */
export interface EditableChapter {
  ordinal: number;
  title: string;
  startBlock: number;
  endBlock: number;
  chars: number;
  confidence: number;
  reasons: string[];
  volume?: string;
}

export function toEditable(chapter: {
  ordinal: number;
  title: string;
  startBlock: number;
  endBlock: number;
  chars: number;
  confidence: number;
  reasons?: string[];
  volume?: string;
}): EditableChapter {
  return {
    ordinal: chapter.ordinal,
    title: chapter.title,
    startBlock: chapter.startBlock,
    endBlock: chapter.endBlock,
    chars: chapter.chars,
    confidence: chapter.confidence,
    reasons: chapter.reasons ? [...chapter.reasons] : [],
    ...(chapter.volume ? { volume: chapter.volume } : {}),
  };
}

function renumber(chapters: EditableChapter[]): EditableChapter[] {
  return chapters.map((chapter, index) => ({ ...chapter, ordinal: index + 1 }));
}

export function splitEditable(
  chapters: EditableChapter[],
  ordinal: number,
  atBlock: number,
  headChars: number,
  tailChars: number,
): EditableChapter[] {
  const index = chapters.findIndex((chapter) => chapter.ordinal === ordinal);
  if (index === -1) throw new Error('没有这一章');
  const target = chapters[index]!;
  if (atBlock <= target.startBlock || atBlock > target.endBlock) {
    throw new Error('拆分点不在本章内部');
  }
  const head: EditableChapter = {
    ...target,
    endBlock: atBlock - 1,
    chars: headChars,
    confidence: 1,
    reasons: [],
  };
  const tail: EditableChapter = {
    ...target,
    startBlock: atBlock,
    title: `${target.title}（续）`,
    chars: tailChars,
    confidence: 1,
    reasons: [],
  };
  return renumber([...chapters.slice(0, index), head, tail, ...chapters.slice(index + 1)]);
}

export function mergeEditable(
  chapters: EditableChapter[],
  ordinalA: number,
  ordinalB: number,
): EditableChapter[] {
  const first = Math.min(ordinalA, ordinalB);
  if (Math.abs(ordinalA - ordinalB) !== 1) throw new Error('只能合并相邻两章');
  const index = chapters.findIndex((chapter) => chapter.ordinal === first);
  if (index === -1) throw new Error('没有这一章');
  const a = chapters[index]!;
  const b = chapters[index + 1]!;
  const merged: EditableChapter = {
    ...a,
    endBlock: b.endBlock,
    chars: a.chars + b.chars,
    confidence: 1,
    reasons: [],
  };
  return renumber([...chapters.slice(0, index), merged, ...chapters.slice(index + 2)]);
}

export function renameEditable(
  chapters: EditableChapter[],
  ordinal: number,
  title: string,
): EditableChapter[] {
  const trimmed = title.trim();
  if (trimmed.length === 0) throw new Error('标题不能为空');
  if (trimmed.length > 80) throw new Error('标题不能超过 80 字');
  return chapters.map((chapter) =>
    chapter.ordinal === ordinal ? { ...chapter, title: trimmed, confidence: 1, reasons: [] } : chapter,
  );
}

export function toCommitChapters(chapters: EditableChapter[]) {
  return chapters.map((chapter, index) => ({
    ordinal: index + 1,
    title: chapter.title,
    startBlock: chapter.startBlock,
    endBlock: chapter.endBlock,
  }));
}

export function countChars(
  blocks: Array<{ id: number; text: string }>,
  fromId: number,
  toId: number,
): number {
  let count = 0;
  for (const block of blocks) {
    if (block.id < fromId || block.id > toId) continue;
    for (const char of block.text) {
      if (!/\s/.test(char)) count += 1;
    }
  }
  return count;
}
