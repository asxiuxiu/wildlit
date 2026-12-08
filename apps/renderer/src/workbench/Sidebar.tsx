import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChapterRow } from '@inkframe/shared';
import { VirtualList } from '../components/VirtualList';
import { api } from '../lib/api';
import { useUi } from '../store';

type Row =
  | { type: 'volume'; title: string }
  | { type: 'chapter'; chapter: ChapterRow };

function chapterIndex(rows: Row[], ordinal: number | null): number | null {
  if (ordinal === null) return null;
  const index = rows.findIndex((row) => row.type === 'chapter' && row.chapter.ordinal === ordinal);
  return index === -1 ? null : index;
}

export function ChapterTree({ bookId }: { bookId: string }) {
  const current = useUi((state) => state.currentChapter);
  const setCurrent = useUi((state) => state.setCurrentChapter);
  const requestJump = useUi((state) => state.requestJump);

  const query = useQuery({
    queryKey: ['chapters', bookId],
    queryFn: () => api.listChapters(bookId),
    staleTime: 30_000,
  });

  const rows = useMemo<Row[]>(() => {
    const chapters = query.data ?? [];
    const out: Row[] = [];
    let volume: string | undefined;
    for (const chapter of chapters) {
      if (chapter.volume && chapter.volume !== volume) {
        volume = chapter.volume;
        out.push({ type: 'volume', title: volume });
      }
      out.push({ type: 'chapter', chapter });
    }
    return out;
  }, [query.data]);

  if (query.isLoading) {
    return (
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Array.from({ length: 10 }).map((_, index) => (
          <div key={index} className="skeleton" style={{ width: `${60 + ((index * 13) % 35)}%` }} />
        ))}
      </div>
    );
  }

  if (query.isError) {
    return (
      <div style={{ padding: 12 }}>
        <div className="error-box">
          <div>章节加载失败</div>
          <div className="mono muted">{(query.error as Error).message}</div>
          <button type="button" className="btn btn-sm" onClick={() => query.refetch()}>
            重试
          </button>
        </div>
      </div>
    );
  }

  return (
    <VirtualList
      items={rows}
      rowHeight={26}
      ariaLabel="章节目录"
      scrollToIndex={chapterIndex(rows, current)}
      renderRow={(row) => {
        if (row.type === 'volume') {
          return (
            <div
              className="chapter-tree-item"
              style={{ color: 'var(--text-3)', fontSize: 11, paddingLeft: 12 }}
              title={row.title}
            >
              <span className="t">{row.title}</span>
            </div>
          );
        }
        const chapter = row.chapter;
        return (
          <div
            className="chapter-tree-item"
            data-testid={`tree-chapter-${chapter.ordinal}`}
            role="listitem"
            data-current={chapter.ordinal === current}
            tabIndex={0}
            onClick={() => {
              setCurrent(chapter.ordinal);
              requestJump({ bookId, chapterOrdinal: chapter.ordinal });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setCurrent(chapter.ordinal);
                requestJump({ bookId, chapterOrdinal: chapter.ordinal });
              }
            }}
            title={chapter.title}
          >
            <span className="ord">{chapter.ordinal}</span>
            <span className="t">{chapter.title}</span>
          </div>
        );
      }}
    />
  );
}

export function BookSidebar() {
  const query = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const setView = useUi((state) => state.setView);
  const setCurrent = useUi((state) => state.setCurrentChapter);

  if (query.isLoading) {
    return (
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="skeleton" style={{ width: `${55 + index * 7}%` }} />
        ))}
      </div>
    );
  }

  const books = query.data ?? [];
  if (books.length === 0) {
    return <div style={{ padding: 12, fontSize: 12, color: 'var(--text-3)' }}>还没有导入的书</div>;
  }

  return (
    <div>
      {books.map((book) => (
        <button
          key={book.id}
          type="button"
          className="chapter-tree-item"
          style={{ width: '100%' }}
          title={book.title}
          onClick={() => {
            setCurrent(book.readPosition?.chapterOrdinal ?? 1);
            setView({ kind: 'reader', bookId: book.id });
          }}
        >
          <span className="t">{book.title}</span>
        </button>
      ))}
    </div>
  );
}

export function Sidebar() {
  const view = useUi((state) => state.view);

  return (
    <aside className="sidebar" aria-label="侧栏">
      <div className="sidebar-head">
        <span>{view.kind === 'reader' || view.kind === 'reslice' ? '目录' : '书库'}</span>
        {view.kind === 'reader' || view.kind === 'reslice' ? (
          <span className="meta">Ctrl+B 收起</span>
        ) : null}
      </div>
      {view.kind === 'reader' || view.kind === 'reslice' ? (
        <ChapterTree bookId={view.bookId} />
      ) : (
        <BookSidebar />
      )}
    </aside>
  );
}
