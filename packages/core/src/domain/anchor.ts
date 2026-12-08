export interface Anchor {
  blockStart: number;
  blockEnd: number;
  /** 相对 blockStart 段文本（不含行尾换行）的字符偏移 */
  charStart: number;
  charEnd: number;
  /** 必须与原文逐字一致 */
  quote: string;
}

export type AnchorStatus = 'resolved' | 'unresolved';

export interface LocatedAnchor extends Anchor {
  status: AnchorStatus;
  locatedBy: 'exact' | 'near' | 'scan' | 'none';
  candidates: number;
}
