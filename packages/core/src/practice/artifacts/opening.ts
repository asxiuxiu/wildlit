import { OPENING_FIELDS, OpeningContentSchema, type OpeningContent, type OpeningFieldKey } from '@inkframe/shared';
import { fieldStatus } from '../compare';
import type { ArtifactDef } from './types';

const emptyFields = (): Record<OpeningFieldKey, string> =>
  Object.fromEntries(OPENING_FIELDS.map((field) => [field.key, ''])) as Record<OpeningFieldKey, string>;

/** 开篇结构：8 个字段（PRAC-045） */
export const openingArtifact: ArtifactDef<OpeningContent> = {
  kind: 'opening',
  label: '开篇结构',
  schema: OpeningContentSchema,
  empty: () => ({ fields: emptyFields() }),
  isEmpty: (content) => OPENING_FIELDS.every((field) => content.fields[field.key] === ''),
  constraints: ['maxChars', 'pov', 'forbidden'],
  segments: (content) => OPENING_FIELDS.map((field) => ({ target: { kind: 'field', path: field.key }, label: field.label, text: content.fields[field.key] })),
  check: (content) => {
    const missing = OPENING_FIELDS.filter((field) => !content.fields[field.key].trim());
    return [{
      id: 'fieldsComplete',
      ok: missing.length === 0,
      rule: '8 个字段都已填写',
      actual: missing.length === 0 ? '8/8 已填' : `${8 - missing.length}/8 已填，缺 ${missing.map((field) => field.label).join('、')}`,
      required: '8/8',
      target: missing[0] ? { kind: 'field', path: missing[0].key } : null,
    }];
  },
  compare: (left, right) => OPENING_FIELDS.map((field) => ({
    key: field.key, label: field.label, status: fieldStatus(left.fields[field.key], right.fields[field.key]),
    left: left.fields[field.key], right: right.fields[field.key], leftIndex: null, rightIndex: null,
  })),
};
