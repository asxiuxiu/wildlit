import { READING_LABELS } from '@inkframe/shared';

const enums: Record<string, Record<string, string>> = {
  strength: { weak: '弱', medium: '中', strong: '强' },
  confidence: { low: '低', medium: '中', high: '高' },
};

export function attrName(key: string, index: number) {
  return Object.hasOwn(READING_LABELS, key) ? READING_LABELS[key]! : '补充信息 ' + (index + 1);
}

export function attrValue(key: string, value: unknown): string {
  if (Array.isArray(value)) return value.map(item => attrValue(key, item)).filter(Boolean).join('、');
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value == null) return '';
  if (typeof value === 'object') return attrsText(value);
  const raw = String(value);
  const options = Object.hasOwn(enums, key) ? enums[key] : undefined;
  return options && Object.hasOwn(options, raw) ? options[raw]! : raw;
}

export function attrEntries(value: unknown) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).map(([key, raw], index) => ({ key, name: attrName(key, index), text: attrValue(key, raw) }));
}

export function attrsText(value: unknown): string {
  return attrEntries(value).map(({ name, text }) => name + '：' + text).join('\n');
}

export function detailAttrs(value: unknown, title: string, summary: string) {
  const normalized = (s: string) => s.replace(/[。\s]+/g, '');
  const seen = new Set([normalized(title), normalized(summary), '']);
  return attrEntries(value).filter(({ key, text }) => {
    const clean = normalized(text);
    if (seen.has(clean)) return false;
    if (['usage', 'context', 'transfer', 'interpretation', 'observation'].includes(key)
      && clean.length >= 8 && normalized(summary).includes(clean)) return false;
    // 同一值可能同时回答不同的问题，只有完全重复的说明才省略。
    if (clean.length >= 8) seen.add(clean);
    return true;
  });
}
