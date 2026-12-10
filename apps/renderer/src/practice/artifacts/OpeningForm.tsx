import { memo, useCallback, useRef } from 'react';
import { OPENING_FIELDS, type OpeningContent, type OpeningFieldKey } from '@inkframe/shared';
import { useFocusTarget } from '../FocusTarget';
import { AutoTextarea } from './AutoTextarea';

interface OpeningFormProps {
  content: OpeningContent;
  readOnly: boolean;
  onChange: (content: OpeningContent) => void;
  onBlur: () => void;
}

const FieldRow = memo(function FieldRow({ field, index, value, readOnly, onChange, onBlur }: {
  field: (typeof OPENING_FIELDS)[number];
  index: number;
  value: string;
  readOnly: boolean;
  onChange: (key: OpeningFieldKey, value: string) => void;
  onBlur: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const located = useFocusTarget({ kind: 'field', path: field.key }, row, input);
  const id = `opening-field-${field.key}`;
  return (
    <div className="opening-field" ref={row} data-target={`field:${field.key}`} data-located={located} data-filled={value.trim() !== ''}>
      <label htmlFor={id} className="opening-field-label">
        <span className="opening-field-index mono">{index + 1}</span>
        {field.label}
      </label>
      <AutoTextarea
        id={id}
        ref={input}
        className="opening-input"
        data-multiline={field.multiline}
        rows={field.multiline ? 3 : 1}
        value={value}
        readOnly={readOnly}
        placeholder={readOnly ? '（未填写）' : field.hint}
        onChange={(event) => onChange(field.key, event.target.value)}
        onBlur={onBlur}
        data-testid={`opening-${field.key}`}
      />
    </div>
  );
});

/** 开篇结构表单：8 个字段（PRAC-045），右侧结构预览按字段顺序显示填写进度，点哪项跳哪项 */
export function OpeningForm({ content, readOnly, onChange, onBlur }: OpeningFormProps) {
  const latest = useRef({ content, onChange });
  latest.current = { content, onChange };
  // 字段行用 memo：输入一个字段时其余 7 行不重渲染
  const stableChange = useCallback((key: OpeningFieldKey, value: string) => latest.current.onChange({ fields: { ...latest.current.content.fields, [key]: value } }), []);
  const filled = OPENING_FIELDS.filter((field) => content.fields[field.key].trim()).length;

  const jump = (key: string): void => {
    const element = document.getElementById(`opening-field-${key}`);
    element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    element?.focus({ preventScroll: true });
  };

  return (
    <div className="opening-form">
      <div className="opening-fields">
        {OPENING_FIELDS.map((field, index) => (
          <FieldRow key={field.key} field={field} index={index} value={content.fields[field.key]} readOnly={readOnly} onChange={stableChange} onBlur={onBlur} />
        ))}
      </div>
      <nav className="structure-preview" aria-label={`结构预览：已填 ${filled}/8`}>
        <span className="structure-preview-title">结构预览 <span className="mono">{filled}/8</span></span>
        {OPENING_FIELDS.map((field, index) => (
          <button key={field.key} type="button" className="structure-step" data-filled={content.fields[field.key].trim() !== ''} onClick={() => jump(field.key)} title={field.label}>
            <span className="structure-dot mono" aria-hidden="true">{index + 1}</span>
            <span className="structure-step-label">{field.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
