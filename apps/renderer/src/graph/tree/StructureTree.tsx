import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { defaultCollapsed, flattenTree, layoutKey, toTree, type SemanticGraph, type TreeRow as Row } from '@inkframe/shared';
import { VirtualList } from '../../components/VirtualList';
import { useChapters, useViewState } from '../data';
import { viewScroll } from '../scroll';
import { TreeRow } from './TreeRow';

interface StructureTreeProps {
  runId: string;
  bookId: string;
  bookTitle: string;
  graph: SemanticGraph;
  selection: string | null;
  currentChapter: number | null;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  initialScrollTop?: number;
}

const ROW_HEIGHT = 26;

export function StructureTree({ runId, bookId, bookTitle, graph, selection, currentChapter, onSelect, onOpen, initialScrollTop }: StructureTreeProps) {
  const chapters = useChapters(bookId);
  const view = useViewState(layoutKey('tree', { kind: 'run', runId }));
  const tree = useMemo(() => toTree(graph, chapters.data ?? [], bookTitle), [graph, chapters.data, bookTitle]);
  const [collapsed, setCollapsed] = useState<Set<string> | null>(null);
  const [cursor, setCursor] = useState<string | null>(selection ? `node:${selection}` : null);
  const listRef = useRef<HTMLDivElement>(null);

  // 折叠状态：读库命中直接用，否则按「当前章所在卷 + 有节点的章」默认展开
  useEffect(() => {
    if (collapsed || !view.loaded || !chapters.data) return;
    const saved = view.state?.collapsed;
    setCollapsed(new Set(saved ?? defaultCollapsed(tree, currentChapter)));
  }, [view.loaded, chapters.data, tree, currentChapter, collapsed, view.state]);

  const rows = useMemo(() => (collapsed ? flattenTree(tree, collapsed) : []), [tree, collapsed]);
  const nodeById = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph]);

  useEffect(() => { if (selection) setCursor(`node:${selection}`); }, [selection]);

  const cursorIndex = rows.findIndex((row) => row.key === cursor);

  const toggle = (key: string, expand?: boolean): void => {
    setCollapsed((current) => {
      const next = new Set(current ?? []);
      const isCollapsed = next.has(key);
      const shouldExpand = expand ?? isCollapsed;
      if (shouldExpand) next.delete(key);
      else next.add(key);
      view.save({ collapsed: [...next] });
      return next;
    });
  };

  const activate = (row: Row): void => {
    setCursor(row.key);
    if (row.kind === 'node') onSelect(row.nodeId);
    else if (row.expandable) toggle(row.key);
  };

  const moveCursor = (index: number): void => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (!row) return;
    setCursor(row.key);
    if (row.kind === 'node') onSelect(row.nodeId);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const row = rows[cursorIndex];
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); moveCursor(cursorIndex + 1); break;
      case 'ArrowUp': event.preventDefault(); moveCursor(cursorIndex <= 0 ? 0 : cursorIndex - 1); break;
      case 'Home': event.preventDefault(); moveCursor(0); break;
      case 'End': event.preventDefault(); moveCursor(rows.length - 1); break;
      case 'ArrowRight':
        if (row && row.kind !== 'node' && row.expandable && !row.expanded) { event.preventDefault(); toggle(row.key, true); }
        else if (row && row.kind !== 'node' && row.expanded) { event.preventDefault(); moveCursor(cursorIndex + 1); }
        break;
      case 'ArrowLeft':
        if (row && row.kind !== 'node' && row.expanded) { event.preventDefault(); toggle(row.key, false); }
        else if (row && row.kind === 'node') { event.preventDefault(); setCursor(row.parentKey); }
        break;
      case 'Enter':
        if (!row) break;
        event.preventDefault();
        if (row.kind === 'node') onOpen(row.nodeId);
        else activate(row);
        break;
      case ' ':
        if (row) { event.preventDefault(); activate(row); }
        break;
      default:
    }
  };

  if (!collapsed) {
    return <div className="tree-skeleton" aria-busy="true">{Array.from({ length: 12 }).map((_, index) => <div key={index} className="skeleton" style={{ width: `${40 + ((index * 17) % 45)}%`, marginLeft: (index % 3) * 16 }} />)}</div>;
  }

  return (
    <div className="structure-tree" ref={listRef}>
      <VirtualList
        items={rows}
        rowHeight={ROW_HEIGHT}
        role="tree"
        ariaLabel="结构树：方向键移动，左右折叠展开，Enter 打开详情"
        tabIndex={0}
        testId="structure-tree"
        onKeyDown={onKeyDown}
        scrollToIndex={cursorIndex === -1 ? null : cursorIndex}
        initialScrollTop={initialScrollTop}
        onScrollTop={(top) => { viewScroll.current = top; }}
        getKey={(row) => row.key}
        renderRow={(row) => (
          <TreeRow
            row={row}
            node={row.kind === 'node' ? nodeById.get(row.nodeId) : undefined}
            evidence={row.kind === 'node' ? graph.evidence[row.nodeId] : undefined}
            selected={row.kind === 'node' && row.nodeId === selection}
            cursor={row.key === cursor}
            current={row.kind === 'chapter' && row.ordinal === currentChapter}
            onActivate={() => activate(row)}
            onToggle={() => toggle(row.key)}
            onOpen={() => row.kind === 'node' && onOpen(row.nodeId)}
          />
        )}
      />
    </div>
  );
}
