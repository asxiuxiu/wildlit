import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ReviewCounts, RunDepth } from '@inkframe/shared';
import { api } from '../lib/api';
import { useLensList } from '../graph/data';
import { errorText } from '../graph/edit';
import { REVIEW_LABEL, DEPTH_LABEL } from '../graph/labels';
import { ReviewTag } from '../graph/StateBadges';

const COLUMNS: Array<keyof ReviewCounts> = ['confirmed', 'discussing', 'needs_reread', 'disputed'];

function LensTable({ lensKey, version, name }: { lensKey: string; version: number; name: string }) {
  const [depth, setDepth] = useState<RunDepth | ''>('');
  const [modelId, setModelId] = useState('');
  const types = useQuery({ queryKey: ['lens-types', lensKey, version], queryFn: () => api.getLensTypes(lensKey, version), staleTime: Infinity });
  const all = useQuery({ queryKey: ['review-stats', lensKey, version, '', ''], queryFn: () => api.getReviewStats(lensKey, version) });
  const filtered = useQuery({
    queryKey: ['review-stats', lensKey, version, depth, modelId],
    queryFn: () => api.getReviewStats(lensKey, version, { ...(depth ? { depth } : {}), ...(modelId ? { modelId } : {}) }),
  });
  const models = useMemo(() => [...new Set((all.data?.rows ?? []).map((row) => row.modelId).filter(Boolean))].sort(), [all.data]);
  // 未筛选时按角度合并各深度、各模型
  const rows = useMemo(() => {
    const order = types.data?.nodeTypes ?? [];
    const sum = new Map<string, { counts: ReviewCounts; edited: number }>();
    for (const row of filtered.data?.rows ?? []) {
      const entry = sum.get(row.nodeType) ?? { counts: { draft: 0, discussing: 0, needs_reread: 0, disputed: 0, confirmed: 0 }, edited: 0 };
      for (const key of Object.keys(entry.counts) as Array<keyof ReviewCounts>) entry.counts[key] += row.counts[key];
      entry.edited += row.edited;
      sum.set(row.nodeType, entry);
    }
    const known = order.map((item) => ({ type: item.type, label: item.label, ...(sum.get(item.type) ?? { counts: { draft: 0, discussing: 0, needs_reread: 0, disputed: 0, confirmed: 0 }, edited: 0 }) }));
    const extra = [...sum.entries()].filter(([type]) => !order.some((item) => item.type === type)).map(([type, value]) => ({ type, label: type, ...value }));
    return [...known, ...extra];
  }, [filtered.data, types.data]);
  const total = rows.reduce((value, row) => value + Object.values(row.counts).reduce((a, b) => a + b, 0), 0);

  return (
    <section className="panel lens-stats" data-testid={`lens-stats-${lensKey}`}>
      <div className="panel-head">
        <span>{name} <span className="meta">· v{version}</span></span>
        <span className="lens-stats-filters">
          <label><span className="sr-only">深度</span><select className="select" value={depth} onChange={(event) => setDepth(event.target.value as RunDepth | '')} aria-label="按深度筛选"><option value="">全部深度</option><option value="quick">{DEPTH_LABEL.quick}</option><option value="deep">{DEPTH_LABEL.deep}</option></select></label>
          <label><span className="sr-only">模型</span><select className="select" value={modelId} onChange={(event) => setModelId(event.target.value)} aria-label="按模型筛选"><option value="">全部模型</option>{models.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>
        </span>
      </div>
      {filtered.isLoading || types.isLoading ? <div className="list-skeleton">{[80, 70, 75].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div> : null}
      {filtered.isError ? <div className="error-box"><span>统计没有加载出来</span><span className="mono meta">{errorText(filtered.error)}</span><button type="button" className="btn btn-sm" onClick={() => void filtered.refetch()}>重试</button></div> : null}
      {filtered.data && total === 0 ? <div className="empty"><h2>这个筛选下还没有 AI 卡片</h2><p>用这种拆法分析过、并在检查器里标过审阅状态后，这里会按角度列出数量。</p></div> : null}
      {filtered.data && total > 0 ? (
        <table className="stats-table">
          <thead>
            <tr>
              <th scope="col">角度</th>
              {COLUMNS.map((key) => <th key={key} scope="col"><ReviewTag review={key} /></th>)}
              <th scope="col" title="用户改过标题或摘要的卡片数">改过标题/摘要</th>
              <th scope="col" className="stats-draft" title="还没审阅，单列，不算进已审">{REVIEW_LABEL.draft}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.type} data-testid={`stats-row-${row.type}`}>
                <th scope="row">{row.label}</th>
                {COLUMNS.map((key) => <td key={key} className="mono" data-zero={row.counts[key] === 0} data-testid={`stats-${row.type}-${key}`}>{row.counts[key]}</td>)}
                <td className="mono" data-zero={row.edited === 0}>{row.edited}</td>
                <td className="mono stats-draft" data-zero={row.counts.draft === 0}>{row.counts.draft}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

/** 设置 · 镜头（S4 §4.4）：按角度看审阅状态的数量。只读，不打分、不排名，不下「镜头好坏」的结论 */
export function LensStatsPage() {
  const lenses = useLensList();
  return (
    <div className="page" data-testid="lens-settings">
      <div className="page-heading">
        <div>
          <h1>拆法</h1>
          <p>只统计 AI 建的卡片。你在检查器里标的「已确认 / 有争议 / 待重读」按角度汇总，用来判断该改哪个角度的提示词；草稿是还没审阅的，单列。</p>
        </div>
      </div>
      {lenses.isLoading ? <div className="list-skeleton"><div className="skeleton" style={{ width: '60%' }} /></div> : null}
      {lenses.isError ? <div className="error-box"><span>拆法没有加载出来</span><button type="button" className="btn btn-sm" onClick={() => void lenses.refetch()}>重试</button></div> : null}
      {(lenses.data ?? []).map((lens) => <LensTable key={lens.id} lensKey={lens.key} version={lens.version} name={lens.name} />)}
    </div>
  );
}
