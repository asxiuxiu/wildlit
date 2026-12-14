import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEventHandler, type ReactNode } from 'react';

interface VirtualListProps<T> {
  items: T[];
  rowHeight: number;
  renderRow: (item: T, index: number) => ReactNode;
  scrollToIndex?: number | null;
  overscan?: number;
  className?: string;
  ariaLabel?: string;
  role?: string;
  /** 首次挂载时恢复的滚动位置（返回原分析位置用） */
  initialScrollTop?: number;
  onScrollTop?: (top: number) => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  tabIndex?: number;
  getKey?: (item: T, index: number) => string | number;
  testId?: string;
}

export function VirtualList<T>({
  items,
  rowHeight,
  renderRow,
  scrollToIndex,
  overscan = 8,
  className,
  ariaLabel,
  role = 'list',
  initialScrollTop,
  onScrollTop,
  onKeyDown,
  tabIndex,
  getKey,
  testId,
}: VirtualListProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(initialScrollTop ?? 0);

  useLayoutEffect(() => {
    if (initialScrollTop === undefined || !ref.current) return;
    ref.current.scrollTo({ top: initialScrollTop, behavior: 'instant' });
    setScrollTop(ref.current.scrollTop);
  }, []); // 只在挂载时恢复一次
  const [height, setHeight] = useState(0);

  // 首次绘制前就测好高度，避免切换视图时短暂只显示预渲染的几行。
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    setHeight(element.clientHeight);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (scrollToIndex === undefined || scrollToIndex === null) return;
    const element = ref.current;
    if (!element) return;
    const top = scrollToIndex * rowHeight;
    const viewTop = element.scrollTop;
    const viewBottom = viewTop + element.clientHeight;
    if (top < viewTop || top > viewBottom - rowHeight) {
      element.scrollTo({ top: Math.max(0, top - element.clientHeight / 2), behavior: 'instant' });
      setScrollTop(element.scrollTop);
    }
  }, [scrollToIndex, rowHeight]);

  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(items.length, Math.ceil((scrollTop + height) / rowHeight) + overscan);

  return (
    <div
      ref={ref}
      className={`vlist ${className ?? ''}`}
      role={role}
      aria-label={ariaLabel}
      tabIndex={tabIndex}
      onKeyDown={onKeyDown}
      data-testid={testId}
      onScroll={(event) => { setScrollTop(event.currentTarget.scrollTop); onScrollTop?.(event.currentTarget.scrollTop); }}
    >
      <div className="vlist-inner" style={{ height: items.length * rowHeight }}>
        <div style={{ position: 'absolute', top: start * rowHeight, left: 0, right: 0 }}>
          {items.slice(start, end).map((item, offset) => (
            <div key={getKey ? getKey(item, start + offset) : start + offset} style={{ height: rowHeight }}>
              {renderRow(item, start + offset)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
