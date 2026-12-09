import { useEffect, useRef, useState } from 'react';
import type { NodeReview } from '@inkframe/shared';
import { ReviewTag } from '../StateBadges';
import { REVIEW_LABEL } from '../labels';

const ORDER: NodeReview[] = ['draft', 'discussing', 'needs_reread', 'disputed', 'confirmed'];

const HINT: Record<NodeReview, string> = {
  draft: '还没审阅',
  discussing: '还在想，没有定论',
  needs_reread: '要回原文再读一遍',
  disputed: '我不同意这个判断',
  confirmed: '我认同这个判断',
};

/** 审阅状态五选一：直接在三轴的「审阅」上改，不进编辑模式。键盘：Enter 打开，↑↓ 选择，Esc 关闭 */
export function ReviewPicker({ value, disabled, onChange }: { value: NodeReview; disabled?: boolean; onChange: (review: NodeReview) => void }) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(ORDER.indexOf(value));
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    setCursor(ORDER.indexOf(value));
    const onDown = (event: MouseEvent): void => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open, value]);

  useEffect(() => { if (open) root.current?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)?.focus(); }, [open, cursor]);

  const close = (): void => { setOpen(false); trigger.current?.focus(); };
  const pick = (review: NodeReview): void => { close(); if (review !== value) onChange(review); };

  return (
    <div className="review-picker" ref={root}>
      <button
        type="button"
        ref={trigger}
        className="axis-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`审阅：${REVIEW_LABEL[value]}，点击修改`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        data-testid="review-picker"
      >
        <ReviewTag review={value} />
        <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.5 3 4 5.5 6.5 3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
      </button>
      {open ? (
        <ul
          className="menu review-menu"
          role="listbox"
          aria-label="审阅状态"
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
            if (event.key === 'ArrowDown') { event.preventDefault(); setCursor((index) => (index + 1) % ORDER.length); }
            if (event.key === 'ArrowUp') { event.preventDefault(); setCursor((index) => (index - 1 + ORDER.length) % ORDER.length); }
            if (event.key === 'Tab') setOpen(false);
          }}
        >
          {ORDER.map((review, index) => (
            <li key={review}>
              <button type="button" role="option" aria-selected={review === value} data-index={index} tabIndex={index === cursor ? 0 : -1} className="menu-item" onClick={() => pick(review)} data-testid={`review-option-${review}`}>
                <ReviewTag review={review} />
                <span className="menu-hint">{HINT[review]}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
