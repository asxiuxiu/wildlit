export interface DiffPart {
  kind: 'same' | 'del' | 'ins';
  text: string;
}

/**
 * 字级差异（LCS）。节点标题 ≤ 40、摘要 ≤ 600 字，O(n·m) 足够；超长时退化为整段替换。
 */
export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : [];
  const a = Array.from(before);
  const b = Array.from(after);
  if (a.length * b.length > 1_000_000) return [{ kind: 'del', text: before }, { kind: 'ins', text: after }].filter((part) => part.text) as DiffPart[];
  const width = b.length + 1;
  const table = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart['kind'], text: string): void => {
    const last = parts.at(-1);
    if (last && last.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('same', a[i]!); i += 1; j += 1; }
    else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) { push('del', a[i]!); i += 1; }
    else { push('ins', b[j]!); j += 1; }
  }
  while (i < a.length) { push('del', a[i]!); i += 1; }
  while (j < b.length) { push('ins', b[j]!); j += 1; }
  return parts;
}
