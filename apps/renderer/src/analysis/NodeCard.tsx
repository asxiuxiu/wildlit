import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useUi } from '../store';

const NODE_TYPE_LABELS: Record<string, string> = {
  opening_mode: '开篇方式',
  protagonist_setup: '主角建立',
  desire_conflict: '欲望与困境',
  first_conflict: '首个冲突',
  info_delivery: '信息投放',
  expectation: '期待',
  chapter_hook: '章末钩子',
};

interface NodeCardProps {
  node: {
    id: string;
    type: string;
    title: string;
    summary: string;
    attrs: Record<string, unknown>;
    status: string;
    incomplete: boolean;
    createdAt: string;
  };
  runId: string;
}

interface Evidence {
  id: string;
  blockId: number;
  charStart: number;
  charEnd: number;
  quote: string;
  status: string;
}

export function NodeCard({ node, runId }: NodeCardProps) {
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [expanded, setExpanded] = useState(false);
  const requestJump = useUi((state) => state.requestJump);
  const setView = useUi((state) => state.setView);

  useEffect(() => {
    if (expanded) {
      loadEvidence();
    }
  }, [expanded, node.id]);

  const loadEvidence = async () => {
    try {
      const run = await api.getRun(runId);
      const nodeData = run.nodes.find((n) => n.id === node.id);
      if (nodeData) {
        setEvidence([]);
      }
    } catch (error) {
      console.error('加载证据失败', error);
    }
  };

  const handleJumpToEvidence = (blockId: number) => {
    api.getRun(runId).then((run) => {
      requestJump({
        bookId: run.bookId,
        chapterOrdinal: 1,
        blockId,
      });
      setView({ kind: 'reader', bookId: run.bookId });
    });
  };

  const typeLabel = NODE_TYPE_LABELS[node.type] ?? node.type;

  return (
    <div className={`node-card ${node.incomplete ? 'incomplete' : ''}`}>
      <div className="node-header" onClick={() => setExpanded(!expanded)}>
        <span className="node-type">{typeLabel}</span>
        <span className="node-status">{node.status === 'ai_draft' ? 'AI · 草稿' : node.status}</span>
        {node.incomplete && <span className="node-incomplete-badge">未完成</span>}
      </div>

      <h3 className="node-title">{node.title}</h3>
      <p className="node-summary">{node.summary}</p>

      {expanded && (
        <div className="node-evidence">
          <div className="evidence-header">证据 {evidence.length}</div>
          {evidence.length === 0 ? (
            <div className="evidence-empty">暂无证据</div>
          ) : (
            evidence.map((ev) => (
              <div key={ev.id} className="evidence-item">
                <span className="evidence-location">Block {ev.blockId}</span>
                <span className="evidence-quote">「{ev.quote}」</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleJumpToEvidence(ev.blockId)}
                >
                  跳
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
