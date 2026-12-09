import { memo } from 'react';
import type { GraphEvidence, GraphNode, TreeRow as Row } from '@inkframe/shared';
import { StateGlyph } from '../StateBadges';
import { REVIEW_LABEL } from '../labels';

interface TreeRowProps {
  row: Row;
  node?: GraphNode;
  evidence?: GraphEvidence[];
  selected: boolean;
  cursor: boolean;
  current: boolean;
  onActivate: () => void;
  onToggle: () => void;
  onOpen: () => void;
}

const REVIEW_GLYPH = { draft: 'draft', discussing: 'discussing', needs_reread: 'reread', disputed: 'disputed', confirmed: 'confirmed' } as const;

function TreeRowImpl({ row, node, evidence, selected, cursor, current, onActivate, onToggle, onOpen }: TreeRowProps) {
  const indent = { paddingLeft: 8 + row.depth * 16 };
  if (row.kind === 'node') {
    if (!node) return null;
    const pending = (evidence ?? []).filter((item) => !item.located).length;
    return (
      <div
        className="tree-row tree-row-node"
        role="treeitem"
        aria-selected={selected}
        data-selected={selected}
        data-cursor={cursor}
        data-focus-id={node.id}
        data-testid={`tree-node-${node.id}`}
        style={indent}
        onClick={onActivate}
        onDoubleClick={onOpen}
        title={`${node.typeLabel}：${node.title}`}
      >
        <span className="tree-chevron" aria-hidden="true" />
        <span className="tree-review" data-value={node.review} title={REVIEW_LABEL[node.review]}><StateGlyph kind={REVIEW_GLYPH[node.review]} /></span>
        <span className="tree-type">{node.typeLabel}</span>
        <span className="tree-title">{node.title}</span>
        {node.origin === 'user' ? <span className="tree-meta">我</span> : null}
        {node.validity === 'potentially_stale' ? <span className="tree-flag" data-value="stale" title="可能过期"><StateGlyph kind="stale" /></span> : null}
        {pending > 0 ? <span className="tree-flag" data-value="pending" title={`${pending} 条证据待定位`}><StateGlyph kind="pending" /></span> : null}
        {node.incomplete ? <span className="tree-meta">未完成</span> : null}
      </div>
    );
  }
  const label = row.kind === 'book' ? `作品 · ${row.title}` : row.title;
  return (
    <div
      className="tree-row"
      role="treeitem"
      aria-expanded={row.expandable ? row.expanded : undefined}
      data-kind={row.kind}
      data-cursor={cursor}
      data-current={current}
      data-empty={row.kind === 'chapter' && row.count === 0}
      data-testid={row.kind === 'chapter' ? `tree-chapter-row-${row.ordinal}` : undefined}
      style={indent}
      onClick={onActivate}
      title={label}
    >
      <button
        type="button"
        className="tree-chevron"
        tabIndex={-1}
        aria-hidden="true"
        data-open={row.expanded}
        disabled={!row.expandable}
        onClick={(event) => { event.stopPropagation(); onToggle(); }}
      >
        {row.expandable ? <svg width="12" height="12" viewBox="0 0 12 12"><path d="M4.5 3 7.5 6 4.5 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
      </button>
      <span className="tree-title">{label}</span>
      {row.count > 0 ? <span className="tree-count mono" title={row.kind === 'chapter' ? `${row.count} 个节点` : `合计 ${row.count} 个节点`}>{row.count}</span> : null}
    </div>
  );
}

export const TreeRow = memo(TreeRowImpl);
