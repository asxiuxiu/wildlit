import { useMemo } from 'react';
import { isFiltering, type GraphFilters, type NodeReview, type SemanticGraph } from '@inkframe/shared';
import { REVIEW_LABEL } from './labels';

/** 筛选是视图状态：只改变投影输入，不改数据（GRAPH-040）。 */
export function FilterBar({ graph, filters, onChange }: { graph: SemanticGraph; filters: GraphFilters; onChange: (filters: GraphFilters) => void }) {
  const types = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const node of graph.nodes) map.set(node.type, { label: node.typeLabel, count: (map.get(node.type)?.count ?? 0) + 1 });
    return [...map.entries()];
  }, [graph]);
  const reviews = useMemo(() => [...new Set(graph.nodes.map((node) => node.review))] as NodeReview[], [graph]);
  const toggle = <T,>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  if (graph.nodes.length === 0 || (types.length < 2 && reviews.length < 2 && !isFiltering(filters))) return null;
  return (
    <div className="filter-bar" role="toolbar" aria-label="筛选">
      {types.map(([type, info]) => (
        <button key={type} type="button" className="filter-chip" aria-pressed={filters.types.includes(type)} onClick={() => onChange({ ...filters, types: toggle(filters.types, type) })}>
          {info.label}<span className="mono">{info.count}</span>
        </button>
      ))}
      {reviews.length > 1 ? <span className="filter-sep" aria-hidden="true" /> : null}
      {reviews.length > 1 ? reviews.map((review) => (
        <button key={review} type="button" className="filter-chip" aria-pressed={filters.reviews.includes(review)} onClick={() => onChange({ ...filters, reviews: toggle(filters.reviews, review) })}>{REVIEW_LABEL[review]}</button>
      )) : null}
      {filters.chapter !== null ? <span className="filter-chip" aria-pressed="true">第 {filters.chapter} 章</span> : null}
      {isFiltering(filters) ? <button type="button" className="filter-clear" onClick={() => onChange({ types: [], reviews: [], origins: [], chapter: null })}>清除筛选</button> : null}
    </div>
  );
}
