import { memo, useCallback, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { ProseContent } from '@inkframe/shared';
import { useFocusTarget } from '../FocusTarget';
import { AutoTextarea } from './AutoTextarea';

interface ProseEditorProps {
  content: ProseContent;
  readOnly: boolean;
  onChange: (content: ProseContent) => void;
  onBlur: () => void;
}

let idSeq = 0;
const newId = (): string => `p${(idSeq += 1)}`;

const ParagraphRow = memo(function ParagraphRow({ id, index, text, readOnly, register, onKeyDown, onInput, onBlur }: {
  id: string;
  index: number;
  text: string;
  readOnly: boolean;
  register: (id: string, element: HTMLTextAreaElement | null) => void;
  onKeyDown: (index: number, event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onInput: (index: number, value: string, caret: number) => void;
  onBlur: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const located = useFocusTarget({ kind: 'paragraph', index }, row, input);
  return (
    <div className="prose-paragraph" ref={row} data-target={`paragraph:${index}`} data-located={located}>
      <span className="prose-index mono" aria-hidden="true">§{index + 1}</span>
      <AutoTextarea
        ref={(element) => { input.current = element; register(id, element); }}
        className="prose-input"
        rows={1}
        value={text}
        readOnly={readOnly}
        aria-label={`第 ${index + 1} 段`}
        placeholder={index === 0 && !readOnly ? '从这里开始写。Enter 新起一段，在段首按 Backspace 合回上一段。' : undefined}
        onKeyDown={(event) => onKeyDown(index, event)}
        onChange={(event) => onInput(index, event.target.value, event.target.selectionStart)}
        onBlur={onBlur}
        data-testid={`prose-${index}`}
      />
    </div>
  );
});

/**
 * 正文：段落列表，不做加粗、斜体、标题。段号 §n 悬停或聚焦时显示。
 * Enter 在光标处拆段，段首 Backspace 合入上一段，段尾 Delete 合入下一段；粘贴多行按行拆段。
 */
export function ProseEditor({ content, readOnly, onChange, onBlur }: ProseEditorProps) {
  const ids = useRef<string[]>([]);
  if (ids.current.length !== content.paragraphs.length) {
    ids.current = content.paragraphs.map((_, index) => ids.current[index] ?? newId());
  }
  const elements = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocus = useRef<{ index: number; caret: number } | null>(null);
  const latest = useRef({ content, onChange });
  latest.current = { content, onChange };

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const element = elements.current.get(ids.current[target.index] ?? '');
    if (!element) return;
    element.focus();
    element.setSelectionRange(target.caret, target.caret);
  });

  const commit = (paragraphs: string[], nextIds: string[], focus?: { index: number; caret: number }): void => {
    ids.current = nextIds;
    if (focus) pendingFocus.current = focus;
    latest.current.onChange({ paragraphs });
  };

  const moveTo = (index: number, caret: number): void => {
    const element = elements.current.get(ids.current[index] ?? '');
    element?.focus();
    element?.setSelectionRange(caret, caret);
  };

  const register = useCallback((id: string, element: HTMLTextAreaElement | null) => {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }, []);

  const onInput = useCallback((index: number, value: string, caret: number) => {
    const paragraphs = [...latest.current.content.paragraphs];
    if (!value.includes('\n')) {
      paragraphs[index] = value;
      latest.current.onChange({ paragraphs });
      return;
    }
    const parts = value.split('\n');
    paragraphs.splice(index, 1, ...parts);
    const nextIds = [...ids.current];
    nextIds.splice(index, 1, ids.current[index]!, ...parts.slice(1).map(() => newId()));
    const beforeCaret = value.slice(0, caret).split('\n');
    commit(paragraphs, nextIds, { index: index + beforeCaret.length - 1, caret: beforeCaret.at(-1)!.length });
  }, []);

  const onKeyDown = useCallback((index: number, event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const element = event.currentTarget;
    const { selectionStart, selectionEnd, value } = element;
    const collapsed = selectionStart === selectionEnd;
    const paragraphs = [...latest.current.content.paragraphs];
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      paragraphs.splice(index, 1, value.slice(0, selectionStart), value.slice(selectionEnd));
      const nextIds = [...ids.current];
      nextIds.splice(index + 1, 0, newId());
      commit(paragraphs, nextIds, { index: index + 1, caret: 0 });
      return;
    }
    if (event.key === 'Backspace' && collapsed && selectionStart === 0 && index > 0) {
      event.preventDefault();
      const caret = paragraphs[index - 1]!.length;
      paragraphs.splice(index - 1, 2, paragraphs[index - 1]! + value);
      commit(paragraphs, ids.current.filter((_, i) => i !== index), { index: index - 1, caret });
      return;
    }
    if (event.key === 'Delete' && collapsed && selectionStart === value.length && index < paragraphs.length - 1) {
      event.preventDefault();
      paragraphs.splice(index, 2, value + paragraphs[index + 1]!);
      commit(paragraphs, ids.current.filter((_, i) => i !== index + 1), { index, caret: value.length });
      return;
    }
    if (event.key === 'ArrowUp' && collapsed && selectionStart === 0 && index > 0) {
      event.preventDefault();
      moveTo(index - 1, paragraphs[index - 1]!.length);
      return;
    }
    if (event.key === 'ArrowDown' && collapsed && selectionStart === value.length && index < paragraphs.length - 1) {
      event.preventDefault();
      moveTo(index + 1, 0);
    }
  }, []);

  return (
    <div className="prose-editor" data-readonly={readOnly}>
      {content.paragraphs.map((text, index) => (
        <ParagraphRow key={ids.current[index]} id={ids.current[index]!} index={index} text={text} readOnly={readOnly} register={register} onKeyDown={readOnly ? noop : onKeyDown} onInput={onInput} onBlur={onBlur} />
      ))}
    </div>
  );
}

const noop = (): void => undefined;
