import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SearchHit } from '@inkframe/shared';
import { api } from '../lib/api';

function Excerpt({ text }: { text: string }) {
  const parts = text.split(/(〔[^〕]*〕)/g);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith('〔') && part.endsWith('〕') ? (
          <mark key={index}>{part.slice(1, -1)}</mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

export function SearchPanel({
  bookId,
  onClose,
  onSelect,
}: {
  bookId: string;
  onClose: () => void;
  onSelect: (hit: SearchHit) => void;
}) {
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const search = useQuery({
    queryKey: ['search', bookId, term],
    queryFn: () => api.search(bookId, term),
    enabled: term.length > 0,
    staleTime: 30_000,
  });

  return (
    <section className="search-panel" aria-label="书内搜索">
      <div className="search-head">
        <input
          className="input"
          autoFocus
          placeholder="书内搜索（至少 1 个字）"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') { event.preventDefault(); onClose(); }
            if (event.key === 'Enter') {
              if (query.trim() !== term) setTerm(query.trim());
              else if (search.data?.[0]) onSelect(search.data[0]);
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              document.querySelector<HTMLButtonElement>('.search-hit')?.focus();
            }
          }}
          aria-label="搜索词"
        />
        <span className="meta" style={{ minWidth: 52, textAlign: 'right' }}>
          {term.length > 0 && !search.isLoading ? `${search.data?.length ?? 0} 条` : ''}
        </span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          关闭
        </button>
      </div>
      <div className="search-results" onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const button = (event.target as HTMLElement).closest('.search-hit');
        if (!button) return;
        event.preventDefault();
        const target = event.key === 'ArrowDown' ? button.nextElementSibling
          : button.previousElementSibling ?? document.querySelector('.search-head input');
        if (target instanceof HTMLElement) target.focus();
      }}>
        {term.length === 0 ? (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--text-3)' }}>
            输入关键词搜索原文，按 ↓ 选择结果，回车跳转。
          </div>
        ) : search.isLoading ? (
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="skeleton" style={{ width: `${60 + index * 8}%` }} />
            ))}
          </div>
        ) : search.isError ? (
          <div style={{ padding: 12 }}>
            <div className="error-box">
              <div>搜索失败</div>
              <div className="mono meta">{(search.error as Error).message}</div>
              <button type="button" className="btn btn-sm" onClick={() => search.refetch()}>
                重试
              </button>
            </div>
          </div>
        ) : (search.data?.length ?? 0) === 0 ? (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--text-3)' }}>
            没有找到「{term}」。两字以内会走全文扫描，可能稍慢。
          </div>
        ) : (
          search.data!.map((hit) => (
            <button
              type="button"
              key={`${hit.blockId}-${hit.chapterOrdinal}`}
              className="search-hit"
              onClick={() => onSelect(hit)}
            >
              <div className="hit-meta">
                {hit.chapterTitle}
              </div>
              <div>
                <Excerpt text={hit.excerpt} />
              </div>
            </button>
          ))
        )}
      </div>
    </section>
  );
}
