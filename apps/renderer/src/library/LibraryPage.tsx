import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookSummary } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { useUi } from '../store';
import { BookRow } from './BookRow';

export function LibraryPage() {
  const setView = useUi((state) => state.setView);
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<BookSummary | null>(null);

  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });

  const remove = useMutation({
    mutationFn: (bookId: string) => api.removeBook(bookId),
    onSuccess: async () => {
      setRemoving(null);
      await queryClient.invalidateQueries({ queryKey: ['books'] });
    },
  });

  const open = (book: BookSummary): void => {
    setCurrentChapter(book.readPosition?.chapterOrdinal ?? 1);
    setView({ kind: 'reader', bookId: book.id });
  };

  return (
    <div className="page">
      <div className="page-head">
        <span className="page-title">书库</span>
        <button
          type="button"
          className="btn btn-primary"
          data-testid="import-book"
          onClick={() => setView({ kind: 'import' })}
        >
          导入书籍
        </button>
      </div>

      {books.isLoading ? (
        <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="skeleton" style={{ width: `${50 + ((index * 11) % 40)}%` }} />
          ))}
        </div>
      ) : books.isError ? (
        <div className="empty">
          <div style={{ color: 'var(--danger)' }}>书库加载失败</div>
          <div className="mono meta">{(books.error as Error).message}</div>
          <button type="button" className="btn" onClick={() => books.refetch()}>
            重试
          </button>
        </div>
      ) : (books.data?.length ?? 0) === 0 ? (
        <div className="empty">
          <h2>还没有导入的书</h2>
          <div>支持 TXT。章节识别后可自行拆分、合并、重命名，正文不会被改动。</div>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="choose-file"
            onClick={() => setView({ kind: 'import' })}
          >
            选择文件
          </button>
        </div>
      ) : (
        <div className="book-list">
          {books.data!.map((book) => (
            <BookRow
              key={book.id}
              book={book}
              onOpen={() => open(book)}
              onReslice={() => setView({ kind: 'reslice', bookId: book.id })}
              onRemove={() => setRemoving(book)}
            />
          ))}
        </div>
      )}

      {removing ? (
        <ConfirmDialog
          title="移除这本书"
          message={`《${removing.title}》的正文、章节与阅读位置会一起删除；源文件不会被改动。此操作不可撤销。`}
          confirmLabel="移除"
          danger
          busy={remove.isPending}
          onCancel={() => setRemoving(null)}
          onConfirm={() => remove.mutate(removing.id)}
        />
      ) : null}
    </div>
  );
}
