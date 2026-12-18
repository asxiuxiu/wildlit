import { useId, useRef, useState } from 'react';
import type { BookSummary } from '@inkframe/shared';
import { StartRunDialog } from '../analysis/StartRunDialog';
import { useBookRuns } from '../graph/data';
import { formatCount, relativeTime } from '../lib/format';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';

interface BookRowProps {
  book: BookSummary;
  current: boolean;
  onOpen: () => void;
  onAnalyze: () => void;
  onReslice: () => void;
  onRemove: () => void;
}

export function BookRow({ book, current, onOpen, onAnalyze, onReslice, onRemove }: BookRowProps) {
  const [starting, start] = useState(false);
  const runs = useBookRuns(book.id);
  const position = book.readPosition;
  const menuId = useId();
  const anchor = '--book-' + book.id;
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const setView = useUi(state => state.setView);
  function act(action: () => void) {
    menu.current?.hidePopover();
    trigger.current?.focus();
    action();
  }

  return (
    <article className="book-row" data-current={current && !!position}>
      <Icon name={position ? 'bookmark' : 'library'} />
      <div className="book-info">
        <h2>
          <button type="button" className="book-title" title={book.title} onClick={() => setView({ kind: 'book', bookId: book.id, section: 'overview' })}>
            {book.title}
          </button>
        </h2>
        <p className="meta">
          <span>{book.chapterCount.toLocaleString('zh-CN')} 章 · {formatCount(book.charCount)}字 · {book.charset.toUpperCase()}</span>
          <span className="book-position">{position ? `读到第 ${position.chapterOrdinal} 章 · ${relativeTime(position.updatedAt)}` : '未开始阅读'}</span>
        </p>
        {book.sourceMissing && <p className="warning-text">找不到源文件，仍可阅读已导入的正文</p>}
      </div>
      <div className="book-actions">
        <button type="button" className="btn btn-ghost" onClick={onAnalyze} data-testid={`analyze-${book.id}`}>{runs.data?.length ? '继续分析' : '拆书分析'}</button>
        <button type="button" className="btn" onClick={onOpen}>{position ? '继续阅读' : '开始阅读'}</button>
        <button type="button" className="icon-button" ref={trigger} aria-label={`管理《${book.title}》`} title="更多操作"
          popoverTarget={menuId} style={{ anchorName: anchor }}>
          <Icon name="more" />
        </button>
        <div className="book-options" popover="auto" id={menuId} ref={menu} role="group" aria-label="书籍操作"
          style={{ positionAnchor: anchor }}>
          <button type="button" onClick={() => act(() => start(true))}><Icon name="plus" />新建分析</button>
          <button type="button" onClick={() => act(onReslice)}><Icon name="settings" />重新切分</button>
          <button type="button" className="book-remove" onClick={() => act(onRemove)}><Icon name="trash" />移除</button>
        </div>
      </div>
      {starting && <StartRunDialog bookId={book.id} onCancel={() => start(false)} onStarted={runId => setView({ kind: 'analysis', bookId: book.id, runId })} />}
    </article>
  );
}
