import { useEffect, useMemo, useState } from 'react';
import type { GraphEvidence, ModelRef, RunGraphResponse } from '@inkframe/shared';
import { OriginTag, ReviewTag, ValidityTag } from '../StateBadges';
import { useGraphUi } from '../state';
import { goto } from '../../reader/jump';
import { EvidenceList } from './EvidenceList';
import { MismatchDialog } from './MismatchDialog';
import { RelationList } from './RelationList';
import { SourceBlock } from './SourceBlock';

type Tab = 'detail' | 'evidence' | 'discuss' | 'practice';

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
  loading: boolean;
  onCollapse: () => void;
}

export function NodeInspector({ graph, model, loading, onCollapse }: NodeInspectorProps) {
  const selection = useGraphUi((state) => state.selection);
  const select = useGraphUi((state) => state.select);
  const evidenceIndex = useGraphUi((state) => state.evidenceIndex);
  const setEvidenceIndex = useGraphUi((state) => state.setEvidenceIndex);
  const [tab, setTab] = useState<Tab>('detail');
  const [mismatch, setMismatch] = useState<GraphEvidence | null>(null);
  const nodes = useMemo(() => new Map((graph?.nodes ?? []).map((node) => [node.id, node])), [graph]);
  const node = selection ? nodes.get(selection) : undefined;
  const evidence = node && graph ? graph.evidence[node.id] ?? [] : [];

  useEffect(() => { if (tab === 'evidence' && !node) setTab('detail'); }, [node, tab]);

  const jump = (index: number): void => {
    if (!graph || !node) return;
    setEvidenceIndex(index);
    goto({ bookId: graph.bookId, runId: graph.runId, nodeId: node.id, evidence, index, focus: 'evidence-row' });
  };
  const pick = (index: number): void => {
    setEvidenceIndex(index);
    if (!evidence[index]?.located) setMismatch(evidence[index] ?? null);
  };

  const head = (
    <div className="panel-head">
      <span>节点详情</span>
      <button type="button" className="icon-button" onClick={onCollapse} aria-label="收起节点详情">›</button>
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
          <p>选择一个节点，查看它的来源、证据和关系。</p>
          <p className="meta">方向键在视图内移动，Enter 跳到原文，Backspace 从原文返回。</p>
        </div>
      </div>
    );
  }

  const attrs = Object.entries(node.attrs);
  const current = Math.min(evidenceIndex, Math.max(0, evidence.length - 1));
  return (
    <div className="inspector-content" data-testid="node-inspector">
      {head}
      <div className="inspector-tabs" role="tablist" aria-label="节点检查器">
        {([['detail', '详情'], ['evidence', `证据 ${evidence.length}`], ['discuss', '讨论'], ['practice', '练习']] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className="inspector-tab" onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      <div className="inspector-scroll" key={node.id}>
        <div className="inspector-fade">
          <div className="inspector-type">{node.typeLabel}{node.chapterOrdinal ? ` · 第 ${node.chapterOrdinal} 章` : ' · 未归章'}</div>
          {node.typeQuestion ? <p className="inspector-question" data-testid="node-question"><span className="inspector-question-label">回答</span>{node.typeQuestion}</p> : null}
          <h2 className="inspector-title">{node.title}</h2>
          <div className="axis-row" aria-label="状态">
            <span className="axis"><span className="axis-name">来源</span><OriginTag origin={node.origin} /></span>
            <span className="axis"><span className="axis-name">审阅</span>{node.incomplete ? <span className="state-tag" data-axis="incomplete">未完成</span> : <ReviewTag review={node.review} />}</span>
            <span className="axis"><span className="axis-name">有效性</span><ValidityTag validity={node.validity} showFresh /></span>
          </div>
          {tab === 'detail' ? (
            <>
              <p className="inspector-summary">{node.summary}</p>
              {attrs.length > 0 ? <dl className="attr-list">{attrs.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{formatAttr(value)}</dd></div>)}</dl> : null}
              <section className="inspector-section">
                <h3>证据 <span className="meta">{evidence.filter((item) => item.located).length}/{evidence.length} 已定位 · [ ] 切换</span></h3>
                <EvidenceList evidence={evidence} current={current} onPick={pick} onJump={jump} onMismatch={(index) => setMismatch(evidence[index] ?? null)} />
              </section>
              <section className="inspector-section">
                <h3>关系</h3>
                <RelationList nodeId={node.id} edges={graph.edges} nodes={nodes} onSelect={select} />
              </section>
              <section className="inspector-section">
                <h3>来源</h3>
                <SourceBlock node={node} model={model} />
              </section>
              <p className="stage-note">编辑、合并与讨论在 S4 开放；本阶段节点只读。</p>
            </>
          ) : null}
          {tab === 'evidence' ? (
            <section className="inspector-section">
              <EvidenceList evidence={evidence} current={current} full onPick={pick} onJump={jump} onMismatch={(index) => setMismatch(evidence[index] ?? null)} />
            </section>
          ) : null}
          {tab === 'discuss' ? <p className="stage-note">围绕这个节点的上下文讨论在 S4 开放。那时 AI 回复与你的结论会分开保存。</p> : null}
          {tab === 'practice' ? <p className="stage-note">针对这个节点的练习在 S5 开放；练习会从真实节点创建，不预填 AI 答案。</p> : null}
        </div>
      </div>
      {mismatch ? <MismatchDialog evidence={mismatch} onClose={() => setMismatch(null)} /> : null}
    </div>
  );
}
