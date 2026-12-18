import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../workbench/Icon';
import { createPortal } from 'react-dom';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  /** 打开时聚焦的元素选择器；默认第一个可聚焦元素 */
  initialFocus?: string;
  testId?: string;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 模态：保存触发元素、约束 Tab、Esc 关闭、关闭后焦点回到触发元素（交互契约 §五）。 */
export function Modal({ title, onClose, children, width = 560, initialFocus, testId }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const trigger = useRef<Element | null>(document.activeElement);

  useLayoutEffect(() => {
    const dialog = ref.current;
    const target = (initialFocus ? dialog?.querySelector<HTMLElement>(initialFocus) : null) ?? dialog?.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus();
    const returnTo = trigger.current;
    return () => { if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus(); };
  }, [initialFocus]);

  return createPortal(
    <div
      className="overlay modal-overlay"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
          return;
        }
        if (event.key !== 'Tab' || !ref.current) return;
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} style={{ width }} data-testid={testId}>
        <div className="modal-head"><h3 id={titleId}>{title}</h3></div>
        {children}
        <button type="button" className="icon-button modal-close" aria-label={`关闭「${title}」`} title="关闭（Esc）" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
    </div>, document.body,
  );
}
