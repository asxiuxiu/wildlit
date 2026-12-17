import { Capture } from '../../collection/Editor';
import { READING_LABELS } from '@inkframe/shared';
import { Icon } from '../../workbench/Icon';
import { useEffect, useMemo, useState } from 'react';
import type { Conclusion, GraphEvidence, ModelRef, RunGraphResponse } from '@inkframe/shared';
import { api } from '../../lib/api';
import { useUi } from '../../store';
import { OriginTag, ValidityTag } from '../StateBadges';
import { useRunLensTypes } from '../data';
import { errorText, refreshNode, saveNode } from '../edit';
import { useGraphUi, type InspectorTab } from '../state';
import { goto } from '../../reader/jump';
import { RecheckDialog } from '../../analysis/RecheckDialog';
import { AddEvidenceForm } from './AddEvidenceForm';
import { ConclusionEditor } from './ConclusionEditor';
import { ConclusionList } from './ConclusionList';
import { DiscussionPanel } from './DiscussionPanel';
import { EvidenceList } from './EvidenceList';
import { MismatchDialog } from './MismatchDialog';
import { NodeEditor } from './NodeEditor';
import { PracticeTab } from './PracticeTab';
import { QuickAskBar } from './QuickAskBar';
import { RelationList } from './RelationList';
import { ReviewPicker } from './ReviewPicker';
import { RevisionList } from './RevisionList';
import { SourceBlock } from './SourceBlock';
import { StaleBanner } from './StaleBanner';
import { Term } from '../../components/Glossary';

function formatAttr(value: unknown): string {
  if (Array.isArray(value)) return value.length === 0 ? '—' : value.join('、');
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

interface NodeInspectorProps {
  graph: RunGraphResponse | undefined;
  model: ModelRef | null;
  lensId: string | undefined;
  scope: { from: number; to: number } | null;
  loading: boolean;
  onCollapse: () => void;
}

export function NodeInspector({ graph, model, lensId, scope, loading, onCollapse }: NodeInspectorProps) {
  const selection = useGraphUi((state) => state.selection);
  const select = useGraphUi((state) => state.select);
  const evidenceIndex = useGraphUi((state) => state.evidenceIndex);
  const setEvidenceIndex = useGraphUi((state) => state.setEvidenceIndex);
  const tab = useGraphUi((state) => state.inspectorTab);
  const setTab = useGraphUi((state) => state.setInspectorTab);
  const setView = useUi((state) => state.setView);
  const showToast = useUi((state) => state.showToast);
  const { lens, types } = useRunLensTypes(lensId);
  const [mismatch, setMismatch] = useState<GraphEvidence | null>(null);
  const [editing, setEditing] = useState(false);
  const [writing, setWriting] = useState<{ editing?: Conclusion } | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const nodes = useMemo(() => new Map((graph?.nodes ?? []).map((node) => [node.id, node])), [graph]);
  const node = selection ? nodes.get(selection) : undefined;
  const evidence = node && graph ? graph.evidence[node.id] ?? [] : [];

  useEffect(() => { setEditing(false); setReviewError(null); }, [selection]);

  const typeLabel = (type: string): string => types?.nodeTypes.find((item) => item.type === type)?.label ?? type;
  const relationLabel = (type: string): string => types?.relationTypes.find((item) => item.type === type)?.label ?? '';

  const jump = (index: number): void => {
    if (!graph || !node) return;
    setEvidenceIndex(index);
    goto({ bookId: graph.bookId, runId: graph.runId, nodeId: node.id, evidence, index, focus: 'evidence-row' });
  };
  const pick = (index: number): void => {
    setEvidenceIndex(index);
    if (!evidence[index]?.located) setMismatch(evidence[index] ?? null);
  };
  const removeEvidence = async (index: number, reason: string): Promise<void> => {
    const target = evidence[index];
    if (!node || !target) return;
    try {
      const result = await api.removeEvidence(node.id, target.id, reason || undefined);
      refreshNode(node.runId, result.node);
      // 5 秒内可撤销；之后也能在「修订」里撤回
      showToast({ message: '已移除证据', action: { label: '撤销', run: async () => refreshNode(node.runId, (await api.restoreEvidence(node.id, target.id)).node) } });
    } catch (err) {
      showToast({ message: `移除失败：${errorText(err)}` });
    }
  };
  const changeReview = async (review: Parameters<typeof saveNode>[1]['review']): Promise<void> => {
    if (!node || !review) return;
    setReviewError(null);
    try {
      const result = await saveNode(node, { review });
      if (!result.ok) setReviewError('卡片刚在别处被修改过，已刷新为最新版本，请再选一次。');
    } catch (err) {
      setReviewError(errorText(err));
    }
  };

  const head = (
    <div className="panel-head">
      <span>卡片详情</span>
      <button type="button" className="icon-button" onClick={onCollapse} aria-label="收起卡片详情"><Icon name="right" /></button>
    </div>
  );

  if (loading) {
    return <div className="inspector-content">{head}<div className="inspector-scroll"><div className="list-skeleton">{[70, 45, 90, 60].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div></div></div>;
  }
  if (!node || !graph) {
    return (
      <div className="inspector-content">
        {head}
        <div className="inspector-scroll inspector-idle">
          <p>选择一张卡片，查看它的来源、证据和关系，或者和 AI 讨论它。</p>
          <p className="meta">方向键在视图内移动，Enter 跳到原文，Backspace 从原文返回。</p>
        </div>
      </div>
    );
  }

  const attrs = Object.entries(node.attrs);
  const current = Math.min(evidenceIndex, Math.max(0, evidence.length - 1));
  const tabs: Array<[InspectorTab, string]> = [['detail', '详情'], ['evidence', `证据 ${evidence.length}`], ['discuss', node.messageCount > 0 ? `讨论 ${node.messageCount}` : '讨论'], ['revisions', '修订'], ['practice', '练习']];
  const recheckEvidence = [...evidence, ...(node.staleChildren ?? []).flatMap((id) => graph.evidence[id] ?? [])];
  const header = (
    <div className="inspector-node-head">
      <div className="inspector-type-row">
        <span className="inspector-type">{node.typeLabel}{node.chapterOrdinal ? ` · 第 ${node.chapterOrdinal} 章` : ' · 未归章'}</span>
        {tab === 'detail' && !editing ? <button type="button" className="btn-text" onClick={() => setEditing(true)} data-testid="node-edit">编辑</button> : null}
      </div>
      {node.typeQuestion && !editing ? <p className="inspector-question" data-testid="node-question"><span className="inspector-question-label">回答</span>{node.typeQuestion}</p> : null}
      {!editing ? <h2 className="inspector-title">{node.title}</h2> : null}
      <div className="axis-row" aria-label="状态">
        <span className="axis"><span className="axis-name"><Term k="draft">来源</Term></span><OriginTag origin={node.origin} /></span>
        <span className="axis axis-review"><span className="axis-name"><Term k="review">审阅</Term></span>{node.incomplete ? <span className="state-tag" data-axis="incomplete">未完成</span> : <ReviewPicker value={node.review} onChange={(review) => void changeReview(review)} />}</span>
        <span className="axis"><span className="axis-name"><Term k="stale">是否需重看</Term></span><ValidityTag validity={node.validity} showFresh /></span>
      </div>
      {reviewError ? <p className="field-error" role="alert">{reviewError}</p> : null}
    </div>
  );

  return (
    <div className="inspector-content" data-testid="node-inspector">
      {head}
      <div className="inspector-tabs" role="tablist" aria-label="卡片检查器">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className="inspector-tab" onClick={() => setTab(key)} data-testid={`inspector-tab-${key}`}>{label}</button>
        ))}
      </div>
      {tab === 'discuss' ? (
        <DiscussionPanel node={node} bookId={graph.bookId} onBack={() => setTab('detail')} onConclude={() => setWriting({})} />
      ) : (
        <>
          <div className="inspector-scroll" key={node.id}>
            <div className="inspector-fade">
              {tab === 'detail' || tab === 'evidence' ? <StaleBanner node={node} nodes={nodes} onSelect={select} onRecheck={() => setRechecking(true)} /> : null}
              {header}
              {tab === 'detail' ? (
                <>
                  {editing ? <NodeEditor node={node} types={types} onDone={() => setEditing(false)} /> : <p className="inspector-summary">{node.summary || <span className="meta">（摘要为空）</span>}</p>}
                  {!editing && attrs.length > 0 ? <dl className="attr-list">{attrs.map(([key, value]) => <div key={key}><dt>{READING_LABELS[key] ?? key}</dt><dd>{formatAttr(value)}</dd></div>)}</dl> : null}
                  {!editing && <Capture kind="node" id={node.id} className="btn btn-sm" label="记下我的读法" />}
                  <ConclusionList node={node} onWrite={(item) => setWriting({ editing: item })} />
                  <button type="button" className="btn btn-sm" onClick={() => useUi.getState().setView({ kind: 'plan', reference: { bookId: graph.bookId, runId: node.runId, nodeId: node.id, title: node.title } })}>引用到我的构思</button>
                  <section className="inspector-section">
                    <h3>证据 <span className="meta">{evidence.filter((item) => item.located).length}/{evidence.length} 已定位 · [ ] 切换</span></h3>
                    <EvidenceList evidence={evidence} current={current} onPick={pick} onJump={jump} onMismatch={(index) => setMismatch(evidence[index] ?? null)} />
                  </section>
                  <section className="inspector-section">
                    <h3>关系</h3>
                    <RelationList nodeId={node.id} edges={graph.edges} nodes={nodes} onSelect={select} editable={{ node, types }} />
                  </section>
                  <section className="inspector-section">
                    <h3>来源</h3>
                    <SourceBlock node={node} model={model} />
                  </section>
                </>
              ) : null}
              {tab === 'evidence' ? (
                <section className="inspector-section">
                  <EvidenceList evidence={evidence} current={current} full onPick={pick} onJump={jump} onMismatch={(index) => setMismatch(evidence[index] ?? null)} onRemove={(index, reason) => void removeEvidence(index, reason)} />
                  <AddEvidenceForm node={node} />
                </section>
              ) : null}
              {tab === 'revisions' ? <RevisionList node={node} typeLabel={typeLabel} relationLabel={relationLabel} /> : null}
              {tab === 'practice' ? <PracticeTab node={node} /> : null}
            </div>
          </div>
          {tab === 'detail' && !editing ? <QuickAskBar nodeId={node.id} /> : null}
        </>
      )}
      {mismatch ? <MismatchDialog evidence={mismatch} runId={graph.runId} onClose={() => setMismatch(null)} /> : null}
      {writing ? <ConclusionEditor node={node} editing={writing.editing} messageCount={node.messageCount} onClose={() => setWriting(null)} /> : null}
      {rechecking ? (
        <RecheckDialog
          bookId={graph.bookId}
          node={node}
          evidence={recheckEvidence}
          fallback={scope ?? { from: node.chapterOrdinal ?? 1, to: node.chapterOrdinal ?? 1 }}
          maxChapters={(lens?.spec as { maxChapters?: number } | undefined)?.maxChapters ?? 5}
          onCancel={() => setRechecking(false)}
          onStarted={(runId) => { setRechecking(false); setTab('detail'); useGraphUi.setState({ selection: null }); setView({ kind: 'analysis', bookId: graph.bookId, runId }); }}
        />
      ) : null}
    </div>
  );
}
