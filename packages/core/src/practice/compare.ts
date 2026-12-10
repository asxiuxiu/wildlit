import type { ChangeStatus, ComparisonItem } from '@inkframe/shared';

/** 一侧有值一侧为空：增或删；两侧都有且不同：改 */
export function fieldStatus(left: string, right: string): ChangeStatus {
  if (left === right) return 'same';
  if (!left.trim()) return right.trim() ? 'added' : 'same';
  if (!right.trim()) return 'removed';
  return 'modified';
}

const LCS_LIMIT = 4_000_000;

/** 段落级 LCS：返回两侧相同段落的下标对，按顺序 */
function matchParagraphs(left: string[], right: string[]): Array<[number, number]> {
  const a = left.map((text) => text.trim());
  const b = right.map((text) => text.trim());
  if (a.length * b.length > LCS_LIMIT) return [];
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] && a[i] !== '' ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j] && a[i] !== '') { pairs.push([i, j]); i += 1; j += 1; }
    else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i += 1;
    else j += 1;
  }
  return pairs;
}

const paragraphLabel = (leftIndex: number | null, rightIndex: number | null): string => {
  if (leftIndex !== null && rightIndex !== null) return leftIndex === rightIndex ? `§${leftIndex + 1}` : `§${leftIndex + 1} → §${rightIndex + 1}`;
  return `§${(leftIndex ?? rightIndex ?? 0) + 1}`;
};

/**
 * 正文按段落比较（S6 §2）：先用 LCS 对齐内容不变的段落，
 * 两个对齐点之间未对齐的段落按位置配对为「改」，多出来的为「增」或「删」。空段不参与。
 */
export function compareParagraphs(left: string[], right: string[]): ComparisonItem[] {
  const items: ComparisonItem[] = [];
  const push = (leftIndex: number | null, rightIndex: number | null): void => {
    const l = leftIndex === null ? null : left[leftIndex]!;
    const r = rightIndex === null ? null : right[rightIndex]!;
    if ((l ?? '').trim() === '' && (r ?? '').trim() === '') return;
    const status: ChangeStatus = l === null || !l.trim() ? 'added' : r === null || !r.trim() ? 'removed' : l.trim() === r.trim() ? 'same' : 'modified';
    items.push({ key: `p:${leftIndex ?? '-'}:${rightIndex ?? '-'}`, label: paragraphLabel(leftIndex, rightIndex), status, left: l, right: r, leftIndex, rightIndex });
  };
  const gap = (fromL: number, toL: number, fromR: number, toR: number): void => {
    const lefts: number[] = [];
    const rights: number[] = [];
    for (let i = fromL; i < toL; i += 1) if (left[i]!.trim()) lefts.push(i);
    for (let j = fromR; j < toR; j += 1) if (right[j]!.trim()) rights.push(j);
    const paired = Math.min(lefts.length, rights.length);
    for (let k = 0; k < paired; k += 1) push(lefts[k]!, rights[k]!);
    for (let k = paired; k < lefts.length; k += 1) push(lefts[k]!, null);
    for (let k = paired; k < rights.length; k += 1) push(null, rights[k]!);
  };
  let li = 0;
  let ri = 0;
  for (const [l, r] of matchParagraphs(left, right)) {
    gap(li, l, ri, r);
    push(l, r);
    li = l + 1;
    ri = r + 1;
  }
  gap(li, left.length, ri, right.length);
  return items;
}
