import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RecentWork, RecoveryPoint } from '@inkframe/shared';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useUi, type View } from '../store';

const FILTERS: Array<{ key: RecentWork['kind'] | 'all'; label: string }> = [
  { key: 'all', label: '全部类型' },
  { key: 'topic', label:'积累话题' }, { key:'story',label:'构思讨论' },
  { key: 'run', label: '分析' },
  { key: 'reflection', label: '积累' },
  { key: 'method', label: '方法' },
  { key: 'plan', label: '构思' },
  { key: 'reading', label: '阅读' },
];

export function viewOf(item: RecentWork | RecoveryPoint): View {
  if (item.kind === 'topic' || item.kind === 'story') return { kind:'studio',purpose:item.kind === 'topic' ? 'collect' : 'plan',id:item.id,back:{ kind:'records' } };
  if (item.kind === 'reflection') return { kind: 'collection', id: item.id };
  if (item.kind === 'plan') return { kind: 'plan', planId: item.id };
  if ('methodId' in item && item.methodId) return { kind: 'method', methodId: item.methodId };
  if (item.runId && item.bookId) return { kind: 'analysis', bookId: item.bookId, runId: item.runId };
  if (item.bookId) return { kind: 'reader', bookId: item.bookId };
  return { kind: 'library' };
}

export function RecordsPage() {
  const records = useQuery({ queryKey: ['records'], queryFn: api.records, staleTime: 5_000 });
  const setView = useUi((state) => state.setView);
  const setStatus = useUi((state) => state.setStatus);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);
  const data = records.data;
  const recent = (data?.recent ?? []).filter((item) => filter === 'all' || item.kind === filter);
  return (
    <div className="page records-page" data-testid="records-page">
      <div className="page-heading"><div><h1>记录</h1><p>回到最近的阅读、讨论和构思。</p></div></div>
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
            <p className="meta settings-section">{data && data.recovery.length === 0 ? '没有中途停下的分析。' : '恢复前可查看，不覆盖当前内容。'}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
