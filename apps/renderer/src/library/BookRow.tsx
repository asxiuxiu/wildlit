import { useUi } from '../store';
import { useBookRuns } from '../graph/data';
import { useState } from 'react';
import { StartRunDialog } from '../analysis/StartRunDialog';
import type { BookSummary } from '@inkframe/shared';
import { formatCount, relativeTime } from '../lib/format';

export function BookRow({ book, current, onOpen, onAnalyze, onReslice, onRemove }: { book: BookSummary; current: boolean; onOpen: () => void; onAnalyze: () => void; onReslice: () => void; onRemove: () => void }) {
  const [starting, start] = useState(false);
  const runs = useBookRuns(book.id);
  const position = book.readPosition;
  return (
    <article className="book-row" data-current={current && Boolean(position)}>
      <div className="book-mark" aria-hidden="true"><span>{Array.from(book.title.replace(/^[《「【\s]+/, ''))[0]}</span><i /><i /><i /></div>
      <div className="book-info"><h2><button type="button" className="book-title" title={book.title} onClick={() => useUi.getState().setView({ kind: 'book', bookId: book.id, section: 'overview' })}>{book.title}</button></h2><p>{book.chapterCount.toLocaleString('zh-CN')} 章 · {formatCount(book.charCount)}字 · {book.charset.toUpperCase()}</p><p className="book-position">{position ? `读到第 ${position.chapterOrdinal} 章 · ${relativeTime(position.updatedAt)}` : '章节已确认 · 还没开始读'}</p>{book.sourceMissing ? <p className="warning-text">源文件已不可访问，已导入正文仍可阅读</p> : null}</div>
      <div className="book-actions"><div className="secondary-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={onAnalyze} data-testid={`analyze-${book.id}`}>{runs.data?.length ? '继续分析' : '拆书分析'}</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => start(true)}>新建分析</button><button type="button" className="btn btn-ghost btn-sm" onClick={onReslice}>重新切分</button><button type="button" className="btn btn-ghost btn-sm" onClick={onRemove}>移除</button></div><button type="button" className="btn btn-primary" onClick={onOpen}>{position ? '继续阅读' : '开始阅读'}</button></div>
      {starting && <StartRunDialog bookId={book.id} onCancel={() => start(false)} onStarted={runId => useUi.getState().setView({ kind: 'analysis', bookId: book.id, runId })} />}
    </article>
  );
}
