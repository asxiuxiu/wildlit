import { useEffect, useState, type RefObject } from 'react';
import { emptyFilters } from '@inkframe/shared';
import { StartRunDialog } from '../analysis/StartRunDialog';
import { Capture } from '../collection/Editor';
import { useGraphUi } from '../graph/state';
import { useUi } from '../store';
import { ReadingThought } from './ReadingThought';

interface Anchor { x: number; y: number; quote: string; paragraph?: number; range: Range }

/** 在原位置记下念头或确认问题，取消时恢复选区。 */
export function SelectionAsk({ scrollRef, bookId, chapterOrdinal, chapterStart }: { scrollRef: RefObject<HTMLDivElement | null>; bookId: string; chapterOrdinal: number; chapterStart: number }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [dialog, setDialog] = useState<'ask' | 'thought'>();

  useEffect(() => { setAnchor(null); setDialog(undefined); }, [bookId, chapterOrdinal]);

  useEffect(() => {
    const host = scrollRef.current;
    if (!host || dialog) return;
    const update = (): void => {
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? '';
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const page = host.querySelector('[data-block-id]')?.parentElement;
      if (!range || !text || !page?.contains(range.commonAncestorContainer)) { setAnchor(null); return; }
      // 章内段号包含正文未渲染的空行，不能用 DOM 的子元素下标。
      const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      const block = start?.closest<HTMLElement>('[data-block-id]');
      const paragraph = block ? Number(block.dataset.blockId) - chapterStart + 1 : undefined;
      const rect = range.getBoundingClientRect();
      const box = host.getBoundingClientRect();
      setAnchor({
        x: rect.left + rect.width / 2 - box.left,
        y: (rect.top - box.top < 50 ? Math.min(rect.bottom - box.top + 54, box.height) : rect.top - box.top) + host.scrollTop,
        quote: text,
        paragraph,
        range: range.cloneRange(),
      });
    };
    let timer: number | undefined;
    const onUp = (event?: MouseEvent): void => {
      if ((event?.target as HTMLElement | undefined)?.closest('.selection-ask, .modal-overlay')) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 0);
    };
    const onKey = (event: KeyboardEvent): void => { if (event.shiftKey) onUp(); };
    const onEscape = (event: KeyboardEvent): void => { if (event.key === 'Escape') setAnchor(null); };
    host.addEventListener('mouseup', onUp);
    host.addEventListener('keyup', onKey);
    host.addEventListener('keydown', onEscape);
    const onDown = (event: MouseEvent): void => { if (!(event.target as HTMLElement).closest('.selection-ask, .modal-overlay')) setAnchor(null); };
    document.addEventListener('mousedown', onDown);
    return () => {
      window.clearTimeout(timer);
      host.removeEventListener('mouseup', onUp);
      host.removeEventListener('keyup', onKey);
      host.removeEventListener('keydown', onEscape);
      document.removeEventListener('mousedown', onDown);
    };
  }, [scrollRef, dialog, chapterStart]);

  if (!anchor) return null;
  const passage = { bookId, chapter: chapterOrdinal, quote: anchor.quote };
  const cancel = (): void => {
    setDialog(undefined);
    const selection = window.getSelection();
    if (selection && anchor.range.commonAncestorContainer.isConnected) {
      selection.removeAllRanges();
      selection.addRange(anchor.range);
    }
  };
  return (
    <div className="selection-ask" style={{ left: `clamp(min(50%, 120px), ${anchor.x}px, max(50%, 100% - 120px))`, top: anchor.y }}>
      <Capture passage={passage} className="btn btn-sm" label="摘录" />
      <button type="button" className="btn btn-sm" onClick={() => setDialog('thought')} aria-haspopup="dialog">记个念头</button>
      <button type="button" className="btn btn-sm btn-primary" onClick={() => setDialog('ask')} data-testid="selection-ask" aria-haspopup="dialog">就这段提问</button>
      {dialog === 'thought' && <ReadingThought passage={passage} onCancel={cancel} onSaved={() => {
        setDialog(undefined);
        setAnchor(null);
        requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
      }} />}
      {dialog === 'ask' ? (
        <StartRunDialog
          bookId={bookId}
          defaultFrom={chapterOrdinal}
          defaultTo={chapterOrdinal}
          selection={{ chapter: chapterOrdinal, paragraph: anchor.paragraph, quote: anchor.quote }}
          onCancel={cancel}
          onStarted={(runId) => {
            useGraphUi.setState({ selection: null, filters: emptyFilters(), inspectorTab: 'detail', evidenceIndex: 0 });
            useUi.getState().setView({ kind: 'analysis', bookId, runId });
          }}
        />
      ) : null}
    </div>
  );
}
