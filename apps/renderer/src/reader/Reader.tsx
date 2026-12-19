import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BookSummary } from '@inkframe/shared';
import { queryClient } from '../lib/queryClient';
import { api } from '../lib/api';
import { useUi } from '../store';
import { useGraphUi } from '../graph/state';
import { HighlightOverlay, type Highlight } from './HighlightOverlay';
import { back, canGoBack, stepEvidence } from './jump';
import { ParagraphList } from './ParagraphList';
import { SelectionAsk } from './SelectionAsk';
import { ReturnBar } from './ReturnBar';
import { SearchPanel } from './SearchPanel';

/** 跳转后目标段落距阅读区顶部的距离（不贴边） */
const JUMP_OFFSET = 120;
let highlightSeq = 0;

export function Reader({ bookId, initialOrdinal }: { bookId: string; initialOrdinal?: number }) {
  const setCurrentChapter = useUi((state) => state.setCurrentChapter);
  const setStatus = useUi((state) => state.setStatus);
  const jump = useUi((state) => state.jump);
  const clearJump = useUi((state) => state.clearJump);
  const searchOpen = useUi((state) => state.searchOpen);
  const setSearchOpen = useUi((state) => state.setSearchOpen);
  const toggleInspector = useUi((state) => state.toggleInspector);
  const inspectorCollapsed = useUi((state) => state.inspectorCollapsed);
  const requestJump = useUi((state) => state.requestJump);

  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<number | null>(null);
  const pendingOffset = useRef(0);
  const pendingHighlight = useRef<Omit<Highlight, 'key'> | null>(null);
  const evidenceMode = useGraphUi((state) => state.evidenceFocus !== null);
  const visiting = useUi(s => s.view.kind === 'reader' && !!s.view.returnTo);
  const checkingSource = useGraphUi((state) => state.stack.length > 0) || visiting;
  const lastSaved = useRef('');
  const saveTimer = useRef<number | undefined>(undefined);

  const [ordinal, setOrdinal] = useState<number | null>(initialOrdinal ?? null);
  const [flashBlock, setFlashBlock] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [restored, setRestored] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  const book = books.data?.find((item) => item.id === bookId);

  const chaptersQuery = useQuery({
    queryKey: ['chapters', bookId],
    queryFn: () => api.listChapters(bookId),
    staleTime: 30_000,
  });
  const chapters = chaptersQuery.data ?? [];
  const chapter = useMemo(
    () => chapters.find((item) => item.ordinal === ordinal) ?? null,
    [chapters, ordinal],
  );

  const positionQuery = useQuery({
    queryKey: ['position', bookId],
    queryFn: () => api.getPosition(bookId),
    staleTime: 30_000,
  });

  useEffect(() => {
    if (ordinal !== null || chaptersQuery.data === undefined || positionQuery.isLoading) return;
    const saved = positionQuery.data;
    const target = initialOrdinal ?? saved?.chapterOrdinal ?? 1;
    setOrdinal(target);
    if (saved && saved.chapterOrdinal === target && pendingScroll.current === null) {
      pendingScroll.current = saved.blockId;
      pendingOffset.current = 0;
      setRestoreMessage(`已回到第 ${target} 章 · 上次位置`);
    }
  }, [ordinal, chaptersQuery.data, positionQuery.data, positionQuery.isLoading, initialOrdinal]);

  const blocksQuery = useQuery({
    queryKey: ['blocks', bookId, chapter?.startBlock, chapter?.endBlock],
    queryFn: () => api.getBlocks(bookId, chapter!.startBlock, chapter!.endBlock),
    enabled: chapter !== null,
  });
  const blocks = blocksQuery.data ?? [];

  /** 把段落放到距顶部 offset 处；不用平滑滚动，保证定位准确 */
  const scrollToBlock = (blockId: number, offset: number): boolean => {
    const container = scrollRef.current;
    const element = container?.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`);
    if (!container || !element) return false;
    const top = element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - offset;
    container.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
    return true;
  };

  const land = (blockId: number, offset: number): void => {
    if (!scrollToBlock(blockId, offset)) return;
    const marked = pendingHighlight.current;
    pendingHighlight.current = null;
    if (marked && marked.blockId === blockId) {
      highlightSeq += 1;
      setHighlight({ ...marked, key: highlightSeq });
    } else {
      setFlashBlock(blockId);
      window.setTimeout(() => setFlashBlock(null), 1600);
    }
  };

  useEffect(() => {
    if (ordinal === null) return;
    setCurrentChapter(ordinal);
    if (positionQuery.data?.chapterOrdinal !== ordinal) setRestoreMessage(null);
  }, [ordinal, setCurrentChapter]);

  useEffect(() => {
    if (!chapter) return;
    setStatus({
      left: `第 ${chapter.ordinal} / ${chapters.length} 章 · ${chapter.chars.toLocaleString('zh-CN')} 字`,
      right: book?.charset.toUpperCase(),
    });
  }, [chapter, chapters.length, setStatus, book?.charset]);

  // 换章：没有待恢复的位置就回到章首
  useEffect(() => {
    if (!chapter) return;
    if (pendingScroll.current === null) {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [chapter?.ordinal]);

  // 恢复 / 跳转到指定段落
  useEffect(() => {
    if (!blocksQuery.data || !chapter) return;
    if (pendingScroll.current !== null) {
      const target = pendingScroll.current;
      pendingScroll.current = null;
      land(target, pendingOffset.current);
    }
    setRestored(true);
  }, [blocksQuery.data, chapter]);

  useEffect(() => {
    if (!jump || jump.bookId !== bookId) return;
    pendingHighlight.current = jump.highlight && jump.blockId !== undefined ? { blockId: jump.blockId, ...jump.highlight } : null;
    if (!jump.highlight) setHighlight(null);
    pendingOffset.current = JUMP_OFFSET;
    const loaded = chapter?.ordinal === jump.chapterOrdinal && blocksQuery.data !== undefined;
    if (jump.chapterOrdinal !== ordinal || !loaded) {
      // 跨章：先显示目标章骨架，正文到达后再定位
      pendingScroll.current = jump.blockId ?? null;
      setOrdinal(jump.chapterOrdinal);
    } else if (jump.blockId !== undefined) {
      pendingScroll.current = null;
      land(jump.blockId, JUMP_OFFSET);
    }
    clearJump();
  }, [jump, bookId, ordinal, clearJump]);

  const persistPosition = (): void => {
    const container = scrollRef.current;
    // 核对证据时不覆盖读者自己的阅读位置
    if (!container || !chapter || !blocks.length || !restored || checkingSource || evidenceMode || useGraphUi.getState().evidenceFocus) return;
    const top = container.getBoundingClientRect().top + 4;
    let blockId = chapter.startBlock;
    for (const element of container.querySelectorAll<HTMLElement>('[data-block-id]')) {
      const rect = element.getBoundingClientRect();
      if (rect.bottom > top) {
        blockId = Number(element.dataset.blockId);
        break;
      }
    }
    const key = `${chapter.ordinal}:${blockId}`;
    if (key === lastSaved.current) return;
    lastSaved.current = key;
    const position = { chapterOrdinal: chapter.ordinal, blockId, offsetInBlock: 0 };
    const readPosition = { ...position, updatedAt: new Date().toISOString() };
    queryClient.setQueryData(['position', bookId], readPosition);
    queryClient.setQueryData<BookSummary[]>(['books'], books =>
      books?.map(book => book.id === bookId ? { ...book, readPosition } : book));
    void api.putPosition(bookId, position).catch(() => {
      if (lastSaved.current !== key) return;
      lastSaved.current = '';
      useUi.getState().showToast({ message: '阅读位置保存失败，请检查本地服务。' });
      void queryClient.invalidateQueries({ queryKey: ['books'] });
      void queryClient.invalidateQueries({ queryKey: ['position', bookId] });
    });
  };

  // 切换到书库前读出仍挂载的段落，避免丢掉防抖期间最后一次滚动。
  const flush = useRef(persistPosition);
  useLayoutEffect(() => { flush.current = persistPosition; });
  useLayoutEffect(() => () => {
    window.clearTimeout(saveTimer.current);
    flush.current();
    // 直接从核对现场切走时，别让下一本书继承返回条和证据面板。
    if (useUi.getState().view.kind !== 'reader' && useGraphUi.getState().stack.length) {
      useGraphUi.setState({ stack: [], evidenceFocus: null });
    }
  }, []);

  const onScroll = (): void => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(persistPosition, 500);
  };

  useEffect(() => {
    if (!restoreMessage) return;
    const timer = window.setTimeout(() => setRestoreMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [restoreMessage]);

  useEffect(() => {
    if (restored && blocks.length) persistPosition();
    return () => window.clearTimeout(saveTimer.current);
  }, [restored, chapter?.ordinal, blocks.length, evidenceMode]);

  const goChapter = (target: number): void => {
    if (chapters.length === 0) return;
    const clamped = Math.min(chapters.length, Math.max(1, target));
    pendingScroll.current = null;
    setOrdinal(clamped);
  };

  const firstVisibleIndex = (): number => {
    const container = scrollRef.current;
    if (!container) return 0;
    const top = container.getBoundingClientRect().top + 4;
    const elements = Array.from(container.querySelectorAll<HTMLElement>('[data-block-id]'));
    for (let i = 0; i < elements.length; i += 1) {
      if (elements[i]!.getBoundingClientRect().bottom > top) return i;
    }
    return Math.max(0, elements.length - 1);
  };

  const moveBlock = (delta: number): void => {
    const container = scrollRef.current;
    if (!container) return;
    const elements = Array.from(container.querySelectorAll<HTMLElement>('[data-block-id]'));
    const index = Math.min(elements.length - 1, Math.max(0, firstVisibleIndex() + delta));
    elements[index]?.scrollIntoView({ block: 'start' });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === ' ' && target?.closest('button')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('.modal-overlay')) return;

      if (event.key === 'Backspace' && canGoBack()) {
        event.preventDefault();
        back();
      } else if ((event.key === '[' || event.key === ']') && stepEvidence(event.key === ']' ? 1 : -1)) {
        event.preventDefault();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goChapter((ordinal ?? 1) + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goChapter((ordinal ?? 1) - 1);
      } else if (event.key === ' ') {
        event.preventDefault();
        const direction = event.shiftKey ? -1 : 1;
        scrollRef.current?.scrollBy({
          top: (scrollRef.current?.clientHeight ?? 600) * 0.9 * direction,
        });
      } else if (event.key === 'j' || event.key === 'J') {
        event.preventDefault();
        moveBlock(1);
      } else if (event.key === 'k' || event.key === 'K') {
        event.preventDefault();
        moveBlock(-1);
      } else if (event.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ordinal, chapters.length]);

  return (
    <div className="reader">
      <div className="reader-head">
        <button type="button" className="btn btn-sm reader-panel-toggle" aria-label="切换章节目录">目录</button>
        <div className="reader-heading"><span className="meta">第 {chapter?.ordinal ?? '…'} 章 / 共 {chapters.length || '…'} 章</span><h1 title={chapter?.title} data-testid="chapter-title">{chapter?.title ?? '正在载入…'}</h1></div>
        <div className="reader-chapter-actions">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => goChapter((ordinal ?? 1) - 1)} disabled={ordinal === null || ordinal <= 1} aria-label="上一章">← <span>上一章</span></button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => goChapter((ordinal ?? 1) + 1)} disabled={ordinal === null || ordinal >= chapters.length} aria-label="下一章"><span>下一章</span> →</button>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={ordinal === null}
          title="以本章为范围开始一次分析，发送前会让你确认拆法和字数"
          onClick={() => {
            if (ordinal === null) return;
            useUi.getState().setPendingRun({ bookId, chapterFrom: ordinal, chapterTo: ordinal, reason: `从阅读第 ${ordinal} 章发起` });
            useUi.getState().setView({ kind: 'analysis', bookId });
          }}
          data-testid="reader-analyze-chapter"
        >分析本章</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => useUi.getState().setView({ kind: 'analysis', bookId })} data-testid="reader-analyze" title="查看这本书已有的分析">拆书结果</button>
        <button type="button" className="btn btn-sm reader-typography-button" onClick={() => { if (window.innerWidth >= 960) toggleInspector(); }} aria-expanded={!inspectorCollapsed}>排版</button>
      </div>
      <ReturnBar />
      {restoreMessage && !evidenceMode ? <div className="restore-notice" role="status">{restoreMessage}</div> : null}

      <div
        className="reader-scroll"
        data-testid="reader-scroll"
        ref={scrollRef}
        onScroll={onScroll}
        tabIndex={-1}
        data-region="reader"
      >
        {chaptersQuery.isError ? (
          <div className="reader-empty">
            <div style={{ color: 'var(--danger)' }}>章节目录加载失败</div>
            <button type="button" className="btn btn-sm" onClick={() => chaptersQuery.refetch()}>
              重试
            </button>
          </div>
        ) : blocksQuery.isLoading ? (
          <div className="reader-page" style={{ paddingTop: 48 }}>
            {Array.from({ length: 6 }).map((_, index) => (
              <div
                key={index}
                className="skeleton"
                style={{ height: '1em', marginBottom: '0.9em', width: `${70 + ((index * 9) % 25)}%` }}
              />
            ))}
          </div>
        ) : blocksQuery.isError ? (
          <div className="reader-empty">
            <div style={{ color: 'var(--danger)' }}>正文加载失败</div>
            <div className="mono meta">{(blocksQuery.error as Error).message}</div>
            <button type="button" className="btn btn-sm" onClick={() => blocksQuery.refetch()}>
              重试
            </button>
          </div>
        ) : blocks.length === 0 ? (
          <div className="reader-empty">本章没有内容。可能区间切错了，可回到书库重新切分。</div>
        ) : (
          <>
            {chapter && <SelectionAsk scrollRef={scrollRef} bookId={bookId} chapterOrdinal={chapter.ordinal} chapterStart={chapter.startBlock} />}
            <ParagraphList ref={pageRef} blocks={blocks} flashBlockId={flashBlock} overlay={<HighlightOverlay pageRef={pageRef} highlight={highlight} version={blocks} />} />
            <div className="reader-page" style={{ paddingTop: 0 }}>
              <div className="chapter-end">
                <span>第 {chapter?.ordinal} 章 · 本章 {chapter?.chars.toLocaleString('zh-CN')} 字</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    if (chapter?.ordinal === chapters.length) {
                      setSearchOpen(true);
                      return;
                    }
                    const next = chapters.find((item) => item.ordinal === (chapter?.ordinal ?? 0) + 1);
                    if (next) requestJump({ bookId, chapterOrdinal: next.ordinal });
                  }}
                  disabled={chapters.length === 0}
                >
                  {chapter?.ordinal === chapters.length ? '已是最后一章' : '阅读下一章 →'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {searchOpen ? (
        <SearchPanel
          bookId={bookId}
          onClose={() => { setSearchOpen(false); scrollRef.current?.focus(); }}
          onSelect={(hit) => {
            pendingScroll.current = hit.blockId;
            pendingOffset.current = JUMP_OFFSET;
            pendingHighlight.current = null;
            setHighlight(null);
            setSearchOpen(false);
            scrollRef.current?.focus();
            if (hit.chapterOrdinal !== ordinal) {
              setOrdinal(hit.chapterOrdinal);
            } else {
              setOrdinal(hit.chapterOrdinal);
              pendingScroll.current = null;
              land(hit.blockId, JUMP_OFFSET);
            }
          }}
        />
      ) : null}
    </div>
  );
}
