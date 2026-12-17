import { Capture } from '../collection/Editor';
import { useEffect, useState, type RefObject } from 'react';
import { useUi } from '../store';

const QUOTE_MAX = 40;

interface Anchor { x: number; y: number; quote: string }

/**
 * 原文选区上的「就这段提问」（DEC-010）：选中正文后在选区上方出现一个小按钮，
 * 点了打开开始分析对话框，预选「自由提问」与本章，问题里带上选中的原文。仍需用户确认后才发送。
 */
export function SelectionAsk({ scrollRef, bookId, chapterOrdinal }: { scrollRef: RefObject<HTMLDivElement | null>; bookId: string; chapterOrdinal: number | null }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  useEffect(() => {
    const host = scrollRef.current;
    if (!host) return;
    const update = (): void => {
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? '';
      if (!selection || selection.rangeCount === 0 || text.length < 2 || !host.contains(selection.anchorNode)) { setAnchor(null); return; }
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      const box = host.getBoundingClientRect();
      setAnchor({ x: Math.max(95, Math.min(box.width - 95, rect.left + rect.width / 2 - box.left)), y: rect.top - box.top + host.scrollTop, quote: text });
    };
    const onUp = (event?: MouseEvent): void => { if (!(event?.target as HTMLElement | undefined)?.closest('.selection-ask, .modal-overlay')) window.setTimeout(update, 0); };
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setAnchor(null); else if (event.shiftKey) onUp(); };
    host.addEventListener('mouseup', onUp);
    host.addEventListener('keyup', onKey);
    const onDown = (event: MouseEvent): void => { if (!(event.target as HTMLElement).closest('.selection-ask, .modal-overlay')) setAnchor(null); };
    document.addEventListener('mousedown', onDown);
    return () => { host.removeEventListener('mouseup', onUp); host.removeEventListener('keyup', onKey); document.removeEventListener('mousedown', onDown); };
  }, [scrollRef]);

  if (!anchor || chapterOrdinal === null) return null;
  const quote = anchor.quote.length > QUOTE_MAX ? `${anchor.quote.slice(0, QUOTE_MAX)}…` : anchor.quote;
  const ask = (): void => {
    const ui = useUi.getState();
    ui.setPendingRun({
      bookId,
      lensKey: 'ask',
      lensVersion: 1,
      chapterFrom: chapterOrdinal,
      chapterTo: chapterOrdinal,
      question: `「${quote}」这里为什么这样写？`,
      reason: `从第 ${chapterOrdinal} 章的选段发起`,
    });
    window.getSelection()?.removeAllRanges();
    setAnchor(null);
    ui.setView({ kind: 'analysis', bookId });
  };
  return (
    <div className="selection-ask" style={{ left: anchor.x, top: anchor.y }}>
      <Capture passage={{ bookId, chapter: chapterOrdinal, quote: anchor.quote }} className="btn btn-sm" label="摘录" />
      <button type="button" className="btn btn-sm btn-primary" onClick={ask} data-testid="selection-ask" title="用自由提问分析这一段，发送前会让你确认">就这段提问</button>
    </div>
  );
}
