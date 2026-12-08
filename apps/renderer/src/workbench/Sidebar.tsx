import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChapterRow } from '@inkframe/shared';
import { VirtualList } from '../components/VirtualList';
import { api } from '../lib/api';
import { useUi } from '../store';

type Row = { type: 'volume'; title: string } | { type: 'chapter'; chapter: ChapterRow };

export function ChapterTree({ bookId, onSelect }: { bookId: string; onSelect?: () => void }) {
  const current = useUi((state) => state.currentChapter);
  const setCurrent = useUi((state) => state.setCurrentChapter);
  const requestJump = useUi((state) => state.requestJump);
  const query = useQuery({ queryKey: ['chapters', bookId], queryFn: () => api.listChapters(bookId), staleTime: 30_000 });
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let volume: string | undefined;
    for (const chapter of query.data ?? []) {
      if (chapter.volume && chapter.volume !== volume) {
        volume = chapter.volume;
        out.push({ type: 'volume', title: volume });
      }
      out.push({ type: 'chapter', chapter });
    }
    return out;
  }, [query.data]);

  if (query.isLoading) return <div className="list-skeleton">{Array.from({ length: 10 }).map((_, index) => <div key={index} className="skeleton" style={{ width: `${60 + ((index * 13) % 35)}%` }} />)}</div>;
  if (query.isError) return <div className="panel-message error-box"><span>章节加载失败</span><span className="mono meta">{(query.error as Error).message}</span><button type="button" className="btn btn-sm" onClick={() => query.refetch()}>重试</button></div>;

  const scrollToIndex = current === null ? null : rows.findIndex((row) => row.type === 'chapter' && row.chapter.ordinal === current);
  return (
    <VirtualList
      items={rows}
      rowHeight={36}
      ariaLabel="章节目录"
      scrollToIndex={scrollToIndex === -1 ? null : scrollToIndex}
      renderRow={(row) => {
        if (row.type === 'volume') return <div className="chapter-volume" title={row.title}><span className="t">{row.title}</span></div>;
        const chapter = row.chapter;
        const activate = (): void => { setCurrent(chapter.ordinal); requestJump({ bookId, chapterOrdinal: chapter.ordinal }); onSelect?.(); };
        return (
          <div
            className="chapter-tree-item"
            data-testid={`tree-chapter-${chapter.ordinal}`}
            role="listitem"
            data-current={chapter.ordinal === current}
            tabIndex={0}
            onClick={activate}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } }}
            title={chapter.title}
          >
            <span className="chapter-state" aria-hidden="true" />
            <span className="t">{chapter.title}</span>
          </div>
        );
      }}
    />
  );
}

export function Sidebar({ onSelect }: { onSelect?: () => void }) {
  const view = useUi((state) => state.view);
  const collapsed = useUi((state) => state.sidebarCollapsed);
  const toggle = useUi((state) => state.toggleSidebar);
  const bookId = view.kind === 'reader' || view.kind === 'reslice' ? view.bookId : null;
  if (!bookId) return null;
  return (
    <aside className="sidebar" aria-label="章节目录" tabIndex={-1} data-region="sidebar">
      <div className="panel-head"><span>目录</span><button type="button" className="icon-button" onClick={toggle} aria-label={collapsed ? '展开目录' : '收起目录'} title="Ctrl+B">{collapsed ? '›' : '‹'}</button></div>
      <ChapterTree bookId={bookId} onSelect={onSelect} />
    </aside>
  );
}
