import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RecentWork, RecoveryPoint } from '@inkframe/shared';
import { api, ApiError } from '../lib/api';
import { relativeTime } from '../lib/format';
import { queryClient } from '../lib/queryClient';
import { useUi, type View } from '../store';
import { Mochi } from '../workbench/Mochi';

const FILTERS: Array<{ key: RecentWork['kind'] | 'all'; label: string }> = [
  { key: 'all', label: '全部类型' },
  { key: 'run', label: '分析' },
  { key: 'attempt', label: '练习' },
  { key: 'reflection', label: '积累' },
  { key: 'method', label: '方法' },
  { key: 'plan', label: '构思' },
  { key: 'reading', label: '阅读' },
];

export function viewOf(item: RecentWork | RecoveryPoint): View {
  if (item.kind === 'reflection') return { kind: 'collection', id: item.id };
  if (item.kind === 'plan') return { kind: 'plan', planId: item.id };
  if (item.exerciseId) return { kind: 'practice', exerciseId: item.exerciseId, ...(item.attemptId ? { attemptId: item.attemptId } : {}) };
  if ('methodId' in item && item.methodId) return { kind: 'method', methodId: item.methodId };
  if (item.runId && item.bookId) return { kind: 'analysis', bookId: item.bookId, runId: item.runId };
  if (item.bookId) return { kind: 'reader', bookId: item.bookId };
  return { kind: 'library' };
}

/**
 * 记录（SET-001、SET-003）：最近工作、恢复点、延迟复测。
 * 只列真实发生过的事，不打卡、不排名、不推送；复测只在用户点了才创建。
 */
export function RecordsPage() {
  const records = useQuery({ queryKey: ['records'], queryFn: api.records, staleTime: 5_000 });
  const setView = useUi((state) => state.setView);
  const setStatus = useUi((state) => state.setStatus);
  const showToast = useUi((state) => state.showToast);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [retest, setRetest] = useState('');
  const [creating, setCreating] = useState(false);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);
  const data = records.data;
  const recent = (data?.recent ?? []).filter((item) => filter === 'all' || item.kind === filter);
  const chosen = retest || data?.retestable[0]?.exerciseId || '';
  const createRetest = async (): Promise<void> => {
    if (!chosen) return;
    setCreating(true);
    try {
      const created = await api.createAttempt(chosen);
      void queryClient.invalidateQueries({ queryKey: ['exercise', chosen] });
      void queryClient.invalidateQueries({ queryKey: ['records'] });
      setView({ kind: 'practice', exerciseId: chosen, attemptId: created.attemptId });
      showToast({ message: `已创建复测：第 ${created.round} 轮，从空白开始` });
    } catch (error) {
      showToast({ message: error instanceof ApiError ? error.message : '创建失败，请重试' });
    } finally {
      setCreating(false);
    }
  };
  return (
    <div className="page records-page" data-testid="records-page">
      <div className="page-heading"><div><h1>记录</h1><p>最近工作、历史版本和恢复点；不是打卡或训练压力。</p></div></div>
      {records.isError ? <section className="panel empty" role="alert"><p>没能读取记录。</p><button type="button" className="btn" onClick={() => void records.refetch()}>重试</button></section> : null}
      <div className="records-layout">
        <section className="panel" aria-label="最近工作">
          <div className="panel-head">
            <span>最近工作</span>
            <span className="record-filter" role="radiogroup" aria-label="筛选">
              {FILTERS.map((item) => <button key={item.key} type="button" role="radio" aria-checked={filter === item.key} className="filter-chip" onClick={() => setFilter(item.key)}>{item.label}</button>)}
            </span>
          </div>
          {!data ? <div className="list-skeleton">{[80, 70, 75].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%`, height: 48 }} />)}</div> : null}
          {data && recent.length === 0 ? <div className="empty"><p>{filter === 'all' ? '还没有工作记录：导入一本书开始阅读或分析。' : '这一类还没有记录。'}</p></div> : null}
          <ul className="record-list" data-testid="recent-work">
            {recent.map((item) => (
              <li key={`${item.kind}:${item.id}`}>
                <button type="button" className="record-row" onClick={() => setView(viewOf(item))}>
                  <span className="record-title">{item.title}</span>
                  <span className="record-at">{item.at ? relativeTime(item.at) : ''}</span>
                  <span className="record-detail">{item.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="records-side">
          <section className="panel" aria-label="恢复点">
            <div className="panel-head"><span>恢复点</span></div>
            <ul className="record-list" data-testid="recovery-points">
              {(data?.recovery ?? []).map((item) => (
                <li key={`${item.kind}:${item.id}`}>
                  <button type="button" className="record-row" onClick={() => setView(viewOf(item))}>
                    <span className="record-title">{item.title}</span>
                    <span className="record-at">{item.at ? relativeTime(item.at) : ''}</span>
                    <span className="record-detail">{item.detail}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="meta settings-section">{data && data.recovery.length === 0 ? '没有未提交的草稿，也没有中途停下的分析。' : '恢复前可查看，不覆盖当前内容。'}</p>
          </section>
          <section className="panel settings-section" aria-label="延迟复测">
            <h2>延迟复测</h2>
            <Mochi />
            <p className="meta">只在你主动点击时创建：对一个做过的练习空白再写一轮，和之前的版本比较。</p>
            {data && data.retestable.length > 0 ? (
              <>
                <select className="select" value={chosen} onChange={(event) => setRetest(event.target.value)} aria-label="选择练习" data-testid="retest-exercise">
                  {data.retestable.map((item) => <option key={item.exerciseId} value={item.exerciseId}>{item.title} · 已写 {item.rounds} 轮</option>)}
                </select>
                <button type="button" className="btn" disabled={creating} onClick={() => void createRetest()} data-testid="retest-create">{creating ? '正在创建…' : '手动创建一次复测'}</button>
              </>
            ) : <p className="meta">还没有可以复测的练习：先完成一轮并提交或定稿。</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
