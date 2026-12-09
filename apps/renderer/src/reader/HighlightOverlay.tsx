import { useLayoutEffect, useState, type RefObject } from 'react';

export interface Highlight {
  blockId: number;
  charStart: number;
  charEnd: number;
  /** 每次跳转唯一，用于重新触发 2.4 s 强高亮 */
  key: number;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 证据高亮：绝对定位的矩形层，不修改段落 DOM，避免重排（S3 §三）。
 * 引文可以跨段：偏移相对首段，超出部分顺延到后续段落。
 */
function measure(page: HTMLElement, highlight: Highlight): { boxes: Box[]; bar: Box | null } {
  const origin = page.getBoundingClientRect();
  const boxes: Box[] = [];
  let element = page.querySelector<HTMLElement>(`[data-block-id="${highlight.blockId}"]`);
  let start = highlight.charStart;
  let end = highlight.charEnd;
  const range = document.createRange();
  while (element && end > 0) {
    const text = element.firstChild;
    const length = text?.textContent?.length ?? 0;
    const from = Math.max(0, start);
    const to = Math.min(length, end);
    if (text && from < to) {
      range.setStart(text, from);
      range.setEnd(text, to);
      for (const rect of Array.from(range.getClientRects())) {
        if (rect.width < 1) continue;
        const box = { left: rect.left - origin.left, top: rect.top - origin.top, width: rect.width, height: rect.height };
        const last = boxes.at(-1);
        // 同一行的碎片合并为一块
        if (last && Math.abs(last.top - box.top) < 2) {
          const right = Math.max(last.left + last.width, box.left + box.width);
          last.left = Math.min(last.left, box.left);
          last.width = right - last.left;
        } else boxes.push(box);
      }
    }
    start -= length;
    end -= length;
    let next = element.nextElementSibling as HTMLElement | null;
    while (next && !next.dataset.blockId) next = next.nextElementSibling as HTMLElement | null;
    element = next;
  }
  if (boxes.length === 0) return { boxes, bar: null };
  const top = Math.min(...boxes.map((box) => box.top));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  const left = Math.min(...boxes.map((box) => box.left));
  return { boxes, bar: { left: left - 12, top, width: 2, height: bottom - top } };
}

export function HighlightOverlay({ pageRef, highlight, version }: { pageRef: RefObject<HTMLElement | null>; highlight: Highlight | null; version: unknown }) {
  const [layout, setLayout] = useState<{ boxes: Box[]; bar: Box | null }>({ boxes: [], bar: null });
  const [settled, setSettled] = useState(false);

  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page || !highlight) {
      setLayout({ boxes: [], bar: null });
      return;
    }
    const update = (): void => setLayout(measure(page, highlight));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(page);
    return () => observer.disconnect();
  }, [pageRef, highlight, version]);

  useLayoutEffect(() => {
    setSettled(false);
    if (!highlight) return;
    const timer = window.setTimeout(() => setSettled(true), 2400);
    return () => window.clearTimeout(timer);
  }, [highlight?.key]);

  if (!highlight || layout.boxes.length === 0) return null;
  return (
    <div className="evidence-overlay" data-settled={settled} aria-hidden="true" data-testid="evidence-highlight">
      {layout.boxes.map((box, index) => <span key={index} className="evidence-box" style={{ left: box.left - 2, top: box.top, width: box.width + 4, height: box.height }} />)}
      {layout.bar ? <span className="evidence-bar" style={{ left: layout.bar.left, top: layout.bar.top, height: layout.bar.height }} /> : null}
    </div>
  );
}
