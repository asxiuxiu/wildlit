import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GraphNode, NodeRevision } from '@inkframe/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { api } from '../../lib/api';
import { errorText, refreshNode } from '../edit';
import { REVIEW_LABEL, shortDateTime } from '../labels';
import { DiffText } from './DiffText';

const FIELD: Record<string, string> = { title: '标题', summaryMd: '摘要', type: '类型', attrs: '属性', review: '审阅' };
const ROLE: Record<string, string> = { supports: '支持', contradicts: '反对', illustrates: '例证' };

function attrsText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${key}：${Array.isArray(item) ? item.join('、') : String(item)}`).join('\n');
}

function describe(revision: NodeRevision, typeLabel: (type: string) => string): string {
  const patch = revision.patch;
  const quote = typeof patch.quote === 'string' ? `「${patch.quote.length > 18 ? `${patch.quote.slice(0, 18)}…` : patch.quote}」` : '';
  const other = typeof patch.otherTitle === 'string' && patch.otherTitle ? `「${patch.otherTitle}」` : '';
  switch (revision.op) {
    case 'edit':
    case 'revert': {
      const fields = Object.keys(FIELD).filter((key) => key in patch).map((key) => FIELD[key]);
      return `${revision.op === 'revert' ? '回滚：' : '改了'}${fields.join('、') || '内容'}`;
    }
    case 'evidence.add': return `添加证据${quote}${typeof patch.role === 'string' ? ` · ${ROLE[patch.role] ?? patch.role}` : ''}`;
    case 'evidence.remove': return `移除证据${quote}`;
    case 'evidence.restore': return `恢复证据${quote}`;
    case 'evidence.relocate': return `重新定位证据${quote}`;
    case 'edge.add': return `添加关系 ${typeLabel(String(patch.type ?? ''))} ${other}`;
    case 'edge.remove': return `删除关系 ${typeLabel(String(patch.type ?? ''))} ${other}`;
  }
}

function FieldDiff({ revision, typeLabel }: { revision: NodeRevision; typeLabel: (type: string) => string }) {
  const { patch, before } = revision;
  const rows: Array<[string, string, string, 'text' | 'lines']> = [];
  if ('title' in patch) rows.push(['标题', before.title, String(patch.title), 'text']);
  if ('summaryMd' in patch) rows.push(['摘要', before.summary, String(patch.summaryMd), 'text']);
  if ('type' in patch) rows.push(['类型', typeLabel(before.type), typeLabel(String(patch.type)), 'lines']);
  if ('attrs' in patch) rows.push(['属性', attrsText(before.attrs), attrsText(patch.attrs), 'lines']);
  if ('review' in patch) rows.push(['审阅', REVIEW_LABEL[before.review], REVIEW_LABEL[patch.review as keyof typeof REVIEW_LABEL] ?? String(patch.review), 'lines']);
  if (rows.length === 0) return null;
  return (
    <dl className="revision-diff" data-testid="revision-diff">
      {rows.map(([label, from, to, mode]) => <div key={label}><dt>{label}</dt><dd><DiffText before={from} after={to} mode={mode} /></dd></div>)}
    </dl>
  );
}

/** 修订时间线（S4 §4.2）：每次用户编辑一条，可看差异、可回滚；回滚本身也是一条修订 */
export function RevisionList({ node, typeLabel, relationLabel }: { node: GraphNode; typeLabel: (type: string) => string; relationLabel: (type: string) => string }) {
  const query = useQuery({ queryKey: ['revisions', node.id], queryFn: () => api.listRevisions(node.id) });
  const [open, setOpen] = useState<string | null>(null);
  const [reverting, setReverting] = useState<NodeRevision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const label = (type: string): string => relationLabel(type) || typeLabel(type);

  const revert = async (revision: NodeRevision): Promise<void> => {
    setError(null);
    try {
      const result = await api.revert(node.id, revision.id);
      refreshNode(node.runId, result.node);
    } catch (err) {
      setError(errorText(err));
    }
  };

  if (query.isLoading) return <div className="list-skeleton"><div className="skeleton" style={{ width: '80%' }} /><div className="skeleton" style={{ width: '60%' }} /></div>;
  if (query.isError) return <div className="error-box"><span>修订没有加载出来</span><span className="mono meta">{errorText(query.error)}</span><button type="button" className="btn btn-sm" onClick={() => void query.refetch()}>重试</button></div>;
  const revisions = query.data ?? [];
  return (
    <section className="revision-section" data-testid="revision-list">
      <ol className="revision-list">
        {revisions.map((revision) => {
          const hasDiff = revision.op === 'edit' || revision.op === 'revert';
          return (
            <li key={revision.id} className="revision-item" data-op={revision.op}>
              <div className="revision-row">
                <span className="mono revision-seq">#{revision.seq}</span>
                <span className="revision-what">{describe(revision, label)}</span>
                <span className="mono meta revision-time">{shortDateTime(revision.at)}</span>
              </div>
              {revision.note ? <p className="revision-note">{revision.note}</p> : null}
              <div className="revision-actions">
                {hasDiff ? <button type="button" className="btn-text" aria-expanded={open === revision.id} onClick={() => setOpen(open === revision.id ? null : revision.id)} data-testid={`revision-diff-${revision.seq}`}>{open === revision.id ? '收起差异' : '查看差异'}</button> : null}
                {revision.revertible ? <button type="button" className="btn-text" onClick={() => setReverting(revision)} data-testid={`revision-revert-${revision.seq}`}>{hasDiff ? '回滚到修改前' : '撤回这一步'}</button> : null}
              </div>
              {open === revision.id ? <FieldDiff revision={revision} typeLabel={typeLabel} /> : null}
            </li>
          );
        })}
        <li className="revision-item revision-origin">
          <div className="revision-row"><span className="mono revision-seq">#0</span><span className="revision-what">{node.origin === 'ai' ? 'AI 创建草稿' : '我创建'}</span><span className="mono meta revision-time">{shortDateTime(node.createdAt)}</span></div>
          <p className="revision-note">原始草稿记录在运行的工具调用里{node.createdBy ? `（步骤 #${node.createdBy.seq}）` : ''}，始终可追溯。</p>
        </li>
      </ol>
      {revisions.length === 0 ? <p className="inspector-empty">还没有你的修改。</p> : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {reverting ? (
        <ConfirmDialog
          title={`回滚 #${reverting.seq}？`}
          message="回滚会新增一条修订，不删除任何记录；之后仍可再回滚。"
          confirmLabel="回滚"
          onCancel={() => setReverting(null)}
          onConfirm={() => { const target = reverting; setReverting(null); void revert(target); }}
        />
      ) : null}
    </section>
  );
}
