import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { NodeCard } from './NodeCard';

interface ResultStreamProps {
  runId: string;
}

interface Node {
  id: string;
  type: string;
  title: string;
  summary: string;
  attrs: Record<string, unknown>;
  status: string;
  incomplete: boolean;
  createdAt: string;
}

export function ResultStream({ runId }: ResultStreamProps) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadNodes = async () => {
      try {
        const data = await api.getRun(runId);
        setNodes(data.nodes);
      } catch (error) {
        console.error('加载节点失败', error);
      } finally {
        setLoading(false);
      }
    };

    loadNodes();
    const interval = setInterval(loadNodes, 2000);
    return () => clearInterval(interval);
  }, [runId]);

  if (loading) {
    return <div className="result-stream loading">加载中…</div>;
  }

  if (nodes.length === 0) {
    return (
      <div className="result-stream empty">
        <p>还没有节点。Agent 正在阅读原文…</p>
      </div>
    );
  }

  return (
    <div className="result-stream">
      {nodes.map((node) => (
        <NodeCard key={node.id} node={node} runId={runId} />
      ))}
    </div>
  );
}
