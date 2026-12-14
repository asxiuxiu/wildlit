import { modifier } from '../lib/shortcut';
import { Icon } from './Icon';
import { useMemo, useState } from 'react';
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
  const [filter, setFilter] = useState('');
  const term = filter.trim().normalize('NFKC').toLowerCase();
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let volume: string | undefined;
    const ordinal = /^\d+$/.test(term) ? Number(term) : null;
    for (const chapter of query.data ?? []) {
      if (term && (ordinal !== null ? chapter.ordinal !== ordinal : !chapter.title.normalize('NFKC').toLowerCase().includes(term))) continue;
      if (chapter.volume && chapter.volume !== volume) {
        volume = chapter.volume;
        out.push({ type: 'volume', title: volume });
      }
      out.push({ type: 'chapter', chapter });
    }
    return out;
  }, [query.data, term]);

  if (query.isLoading) return <div className="list-skeleton">{Array.from({ length: 10 }).map((_, index) => <div key={index} className="skeleton" style={{ width: `${60 + ((index * 13) % 35)}%` }} />)}</div>;
  if (query.isError) return <div className="panel-message error-box"><span>章节加载失败</span><span className="mono meta">{(query.error as Error).message}</span><button type="button" className="btn btn-sm" onClick={() => query.refetch()}>重试</button></div>;

  const scrollToIndex = current === null ? null : rows.findIndex((row) => row.type === 'chapter' && row.chapter.ordinal === current);
  const activate = (chapter: ChapterRow) => {
    setFilter('');
    setCurrent(chapter.ordinal);
    requestJump({ bookId, chapterOrdinal: chapter.ordinal });
    onSelect?.();
    document.querySelector<HTMLElement>('[data-region="reader"]')?.focus();
  };
  const first = rows.find(row => row.type === 'chapter');
  return (
    <>
      <input className="input chapter-search" type="search" placeholder="章号或章名" aria-label="查找章节"
        value={filter} onChange={event => setFilter(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && first) activate(first.chapter);
          if (event.key === 'Escape' && filter) { event.preventDefault(); setFilter(''); }
        }} />
      {!first && <p className="meta chapter-missing" role="status">没有匹配的章节</p>}
      <VirtualList
        key={term}
        items={rows}
        rowHeight={36}
        ariaLabel="章节目录"
        scrollToIndex={scrollToIndex === -1 ? null : scrollToIndex}
        renderRow={(row) => {
          if (row.type === 'volume') return <div className="chapter-volume" title={row.title}><span className="t">{row.title}</span></div>;
          const chapter = row.chapter;
          return (
            <div
              className="chapter-tree-item"
              data-testid={`tree-chapter-${chapter.ordinal}`}
              role="listitem"
              data-current={chapter.ordinal === current}
              tabIndex={0}
              onClick={() => activate(chapter)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(chapter); } }}
              title={chapter.title}
            >
              <span className="chapter-state" aria-hidden="true" />
              <span className="t">{chapter.title}</span>
            </div>
          );
        }}
      />
    </>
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
      <div className="panel-head"><span>目录</span><button type="button" className="icon-button" onClick={toggle} aria-label={collapsed ? '展开目录' : '收起目录'} title={`${modifier}+B`}><Icon name={collapsed ? 'right' : 'left'} /></button></div>
      <ChapterTree bookId={bookId} onSelect={onSelect} />
    </aside>
  );
}
