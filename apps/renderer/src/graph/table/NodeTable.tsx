import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { layoutKey, toTable, type SemanticGraph, type TableSort, type TableSortKey } from '@inkframe/shared';
import { VirtualList } from '../../components/VirtualList';
import { useViewState } from '../data';
import { useGraphUi } from '../state';
import { viewScroll } from '../scroll';
import { OriginTag, ReviewTag, StateGlyph, ValidityTag } from '../StateBadges';
import { shortDateTime } from '../labels';

interface NodeTableProps {
  runId: string;
  graph: SemanticGraph;
  selection: string | null;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  initialScrollTop?: number;
}

const COLUMNS: Array<{ key: TableSortKey; label: string }> = [
  { key: 'type', label: '类型' },
  { key: 'title', label: '标题' },
  { key: 'review', label: '状态' },
  { key: 'evidence', label: '证据' },
  { key: 'origin', label: '来源' },
  { key: 'updatedAt', label: '更新时间' },
];

export function NodeTable({ runId, graph, selection, onSelect, onOpen, initialScrollTop }: NodeTableProps) {
  const view = useViewState(layoutKey('table', { kind: 'run', runId }));
  const [sort, setSort] = useState<TableSort | null>(null);
  const picks = useGraphUi((state) => state.picks);
  useEffect(() => {
    if (!view.loaded || sort) return;
    const saved = (view.state?.filters as { sort?: TableSort } | undefined)?.sort;
    if (saved) setSort(saved);
  }, [view.loaded, view.state, sort]);

  const rows = useMemo(() => toTable(graph, sort ?? undefined), [graph, sort]);
  const index = rows.findIndex((row) => row.id === selection);

  const changeSort = (key: TableSortKey): void => {
    const next: TableSort = sort?.key === key ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' };
    setSort(next);
    view.save({ filters: { ...(view.state?.filters ?? {}), sort: next } });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))];
      if (next) onSelect(next.id);
    } else if (event.key === 'Home' && rows[0]) {
      event.preventDefault();
      onSelect(rows[0].id);
    } else if (event.key === 'End' && rows.length > 0) {
      event.preventDefault();
      onSelect(rows[rows.length - 1]!.id);
    } else if (event.key === 'Enter' && selection) {
      event.preventDefault();
      onOpen(selection);
    }
  };

  return (
    <div className="node-table" role="grid" aria-label="卡片列表" aria-rowcount={rows.length}>
      <div className="node-table-head" role="row">
        {COLUMNS.map((column) => (
          <button
            key={column.key}
            type="button"
            role="columnheader"
            className={`node-table-cell col-${column.key}`}
            aria-sort={sort?.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
            onClick={() => changeSort(column.key)}
          >
            {column.label}
            <span className="sort-mark" aria-hidden="true">{sort?.key === column.key ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
          </button>
        ))}
      </div>
      <VirtualList
        items={rows}
        rowHeight={28}
        role="rowgroup"
        ariaLabel="卡片行：上下键选择，Enter 打开详情"
        tabIndex={0}
        testId="node-table"
        onKeyDown={onKeyDown}
        scrollToIndex={index === -1 ? null : index}
        initialScrollTop={initialScrollTop}
        onScrollTop={(top) => { viewScroll.current = top; }}
        getKey={(row) => row.id}
        renderRow={(row) => (
          <div
            className="node-table-row"
            role="row"
            aria-selected={row.id === selection}
            data-selected={row.id === selection}
            data-stale={row.validity === 'potentially_stale'}
            data-focus-id={row.id}
            data-testid={`table-row-${row.id}`}
            data-picked={picks.includes(row.id)}
            onClick={(event) => { if (event.ctrlKey || event.metaKey) useGraphUi.getState().togglePick(row.id); else onSelect(row.id); }}
            onDoubleClick={() => onOpen(row.id)}
          >
            <span className="node-table-cell col-type" role="gridcell">{row.typeLabel}</span>
            <span className="node-table-cell col-title" role="gridcell" title={row.title}>{row.title}</span>
            <span className="node-table-cell col-review" role="gridcell">
              {row.incomplete ? <span className="state-tag" data-axis="incomplete">未完成</span> : <ReviewTag review={row.review} />}
              <ValidityTag validity={row.validity} />
            </span>
            <span className="node-table-cell col-evidence mono" role="gridcell">
              {row.locatedCount}/{row.evidenceCount}
              {row.locatedCount < row.evidenceCount ? <span className="state-tag" data-axis="evidence" data-value="pending"><StateGlyph kind="pending" />待定位</span> : null}
            </span>
            <span className="node-table-cell col-origin" role="gridcell"><OriginTag origin={row.origin} /></span>
            <span className="node-table-cell col-updatedAt mono" role="gridcell">{shortDateTime(row.updatedAt)}</span>
          </div>
        )}
      />
      {rows.length === 0 ? <div className="graph-note">当前筛选下没有卡片。筛选只改变显示，不改数据。</div> : null}
    </div>
  );
}
