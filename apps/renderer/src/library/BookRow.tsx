import type { BookSummary } from '@inkframe/shared';
import { formatCount, relativeTime } from '../lib/format';

interface BookRowProps {
  book: BookSummary;
  onOpen: () => void;
  onReslice: () => void;
  onRemove: () => void;
}

export function BookRow({ book, onOpen, onReslice, onRemove }: BookRowProps) {
  const position = book.readPosition;
  const readLine = position
    ? `读到 第 ${position.chapterOrdinal} 章 · ${relativeTime(position.updatedAt)}`
    : '还没开始读';

  return (
    <div className="book-row">
      <div style={{ minWidth: 0 }}>
        <div className="book-title">{book.title}</div>
        <div className="book-meta">
          <span>
            {book.chapterCount} 章 · {formatCount(book.charCount)}字 · {book.charset.toUpperCase()}
          </span>
          <span>{readLine}</span>
          {book.sourceMissing ? <span style={{ color: 'var(--warn)' }}>源文件已不可访问</span> : null}
        </div>
      </div>
      <div className="book-actions">
        <span className="secondary-actions row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReslice}>
            重新切分
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRemove}>
            移除
          </button>
        </span>
        <button type="button" className="btn btn-primary" onClick={onOpen}>
          {position ? '继续阅读' : '开始阅读'}
        </button>
      </div>
    </div>
  );
}
