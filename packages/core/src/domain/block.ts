export type BlockKind = 'paragraph' | 'heading' | 'blank';

/**
 * 正文切片。block 首尾相接铺满 content.text：
 * [offset, offset + length) 恰好是这一段（含行尾换行符，最后一段除外）。
 * id 为整库自增，永不复用。
 */
export interface Block {
  id: number;
  bookId: string;
  offset: number;
  length: number;
  kind: BlockKind;
}

/** 仅解析阶段存在的 block 草稿，id 为本次解析内部的 1..n。 */
export interface BlockDraft {
  id: number;
  offset: number;
  length: number;
  kind: BlockKind;
}

export interface BlockText {
  id: number;
  text: string;
  kind: BlockKind;
}

/** block 的可读正文：去掉 tiles 时附加的行尾换行。 */
export function blockTextOf(text: string, block: { offset: number; length: number }): string {
  const raw = text.slice(block.offset, block.offset + block.length);
  return raw.endsWith('\n') ? raw.slice(0, -1) : raw;
}
