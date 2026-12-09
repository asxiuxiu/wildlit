import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RUN_BUDGETS, type GraphEvidence, type GraphNode, type ModelRef } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { useChapters } from '../graph/data';
import { errorText } from '../graph/edit';

interface RecheckDialogProps {
  bookId: string;
  node: GraphNode;
  /** 本节点与变化的下层节点的证据，用来给出默认范围 */
  evidence: GraphEvidence[];
  fallback: { from: number; to: number };
  maxChapters?: number;
  onCancel: () => void;
  onStarted: (runId: string) => void;
}

/**
 * 重新检查（S4 §5.2）：发起前先确认范围与将读章节（沿用 S2 的确认方式）。
 * 结果是一次新的分析；旧节点与你的结论保持原样，由你比较后自己决定。
 */
export function RecheckDialog({ bookId, node, evidence, fallback, maxChapters = 5, onCancel, onStarted }: RecheckDialogProps) {
  const chapters = useChapters(bookId);
  const model = useQuery<ModelRef | null>({ queryKey: ['default-model'], queryFn: api.getDefaultModel });
  const initial = useMemo(() => {
    const ordinals = evidence.flatMap((item) => (item.anchor ? [item.anchor.chapterOrdinal] : []));
    if (ordinals.length === 0) return fallback;
    const from = Math.min(...ordinals);
    return { from, to: Math.min(Math.max(...ordinals), from + maxChapters - 1) };
  }, [evidence, fallback, maxChapters]);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = chapters.data?.length ?? 0;
  const range = (chapters.data ?? []).filter((chapter) => chapter.ordinal >= from && chapter.ordinal <= to);
  const chars = range.reduce((sum, chapter) => sum + chapter.chars, 0);
  const valid = total > 0 && from >= 1 && to >= from && to <= total && to - from < maxChapters;
  const budget = RUN_BUDGETS.quick;

  const start = async (): Promise<void> => {
    if (!valid) return;
    setStarting(true);
    setError(null);
    try {
      const result = await api.recheck(node.id, { chapterFrom: from, chapterTo: to });
      onStarted(result.runId);
    } catch (err) {
      setError(errorText(err));
      setStarting(false);
    }
  };

  return (
    <Modal title="重新检查这个判断" onClose={onCancel} width={520} testId="recheck-dialog">
      <div className="modal-body">
        <p>以「{node.title}」为目标重新读原文，只回答「{node.typeLabel}」这一个角度。旧节点和你的结论不会被改动，新判断会出现在一次新的分析里。</p>
        <div className="form-field">
          <span>将读章节（最多 {maxChapters} 章）</span>
          <div className="range-row">
            <input className="input mono" type="number" min={1} max={total || undefined} value={from} onChange={(event) => setFrom(Number(event.target.value))} aria-label="起始章" />
            <span className="meta">至</span>
            <input className="input mono" type="number" min={from} max={total || undefined} value={to} onChange={(event) => setTo(Number(event.target.value))} aria-label="结束章" />
            <span className="meta">按证据所在章预选</span>
          </div>
          <ul className="range-preview" data-testid="recheck-chapters">{range.slice(0, maxChapters).map((chapter) => <li key={chapter.ordinal}><span>{chapter.title}</span><span className="mono meta">{chapter.chars.toLocaleString('zh-CN')} 字</span></li>)}</ul>
          {!valid && total > 0 ? <p className="field-error">范围需在 1–{total} 章之间，且不超过 {maxChapters} 章。</p> : null}
        </div>
        <dl className="send-facts">
          <dt>将发送</dt><dd>{range.length} 章 · {chars.toLocaleString('zh-CN')} 字原文，以及这个节点的标题、摘要{node.primaryConclusion ? '和你的主结论（作为待检验的读法）' : ''}</dd>
          <dt>模型</dt><dd className="mono">{model.isLoading ? '…' : model.data ? model.data.modelId : '沿用这次分析的模型'}</dd>
          <dt>预算</dt><dd>{budget.maxSteps} 步 · 读取 {budget.maxChars / 10_000} 万字，任一触顶即停止</dd>
        </dl>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={starting}>取消</button>
        <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={starting || !valid} data-testid="recheck-start">{starting ? '正在启动…' : '开始重新检查'}</button>
      </div>
    </Modal>
  );
}
