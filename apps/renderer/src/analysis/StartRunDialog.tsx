import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ModelRef, RunBudget, RunDepth } from '@inkframe/shared';
import { RUN_BUDGETS } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api, ApiError } from '../lib/api';
import { useChapters } from '../graph/data';

const DEPTHS: Array<{ key: RunDepth; label: string; text: string }> = [
  { key: 'quick', label: '快速', text: '每个角度一个最关键的判断，连 6–10 条主链关系。' },
  { key: 'deep', label: '深入', text: '同一角度可拆出不同机制，补跨章的铺垫与兑现；需要时会请你同意扩大范围。' },
];

function budgetText(budget: RunBudget): string {
  return `${budget.maxSteps} 步 · 读取 ${budget.maxChars / 10_000} 万字 · 输出 ${budget.maxTokensOut / 10_000} 万 token，任一触顶即停止`;
}

interface StartRunDialogProps {
  bookId: string;
  defaultFrom?: number;
  defaultTo?: number;
  /** 预选的镜头 `key:version`（从方法发起时） */
  defaultLens?: string;
  /** 这次分析从哪来，显示在对话框顶部 */
  reason?: string;
  onStarted: (runId: string) => void;
  onCancel: () => void;
}

export function StartRunDialog({ bookId, defaultFrom = 1, defaultTo = 3, defaultLens, reason, onStarted, onCancel }: StartRunDialogProps) {
  const chapters = useChapters(bookId);
  const lenses = useQuery({ queryKey: ['lens'], queryFn: async () => { await api.seedBuiltinLens(); return api.listLens(); }, staleTime: 60_000 });
  const model = useQuery<ModelRef | null>({ queryKey: ['default-model'], queryFn: api.getDefaultModel });
  const [lensKey, setLensKey] = useState<string | null>(null);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [depth, setDepth] = useState<RunDepth>('quick');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (lensKey || !lenses.data?.[0]) return;
    const preferred = defaultLens && lenses.data.some((lens) => `${lens.key}:${lens.version}` === defaultLens) ? defaultLens : null;
    setLensKey(preferred ?? `${lenses.data[0].key}:${lenses.data[0].version}`);
  }, [lenses.data, lensKey, defaultLens]);

  const total = chapters.data?.length ?? 0;
  const range = useMemo(() => (chapters.data ?? []).filter((chapter) => chapter.ordinal >= from && chapter.ordinal <= to), [chapters.data, from, to]);
  const chars = range.reduce((sum, chapter) => sum + chapter.chars, 0);
  const valid = total > 0 && from >= 1 && to >= from && to <= total && to - from < 5;

  const start = async (): Promise<void> => {
    if (!lensKey || !model.data || !valid) return;
    const [key, version] = lensKey.split(':');
    setStarting(true);
    setError(null);
    try {
      const result = await api.createRun({ bookId, lensKey: key!, lensVersion: Number(version), scope: { bookId, chapterFrom: from, chapterTo: to }, model: model.data, depth });
      onStarted(result.runId);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.message}（${err.code}）` : '启动失败');
      setStarting(false);
    }
  };

  return (
    <Modal title="开始拆书分析" onClose={onCancel} width={520} testId="start-run-dialog">
      <div className="modal-body">
        {reason ? <p className="hint-bar hint-info" data-testid="start-run-reason">{reason}：已预选镜头与章节，确认后才开始。</p> : null}
        <label className="form-field">
          <span>镜头</span>
          <select className="select" value={lensKey ?? ''} onChange={(event) => setLensKey(event.target.value)} disabled={!lenses.data}>
            {(lenses.data ?? []).map((lens) => <option key={`${lens.key}:${lens.version}`} value={`${lens.key}:${lens.version}`}>{lens.name} · v{lens.version}</option>)}
          </select>
        </label>
        <div className="form-field">
          <span>章节范围（最多 5 章）</span>
          <div className="range-row">
            <input className="input mono" type="number" min={1} max={total || undefined} value={from} onChange={(event) => setFrom(Number(event.target.value))} aria-label="起始章" />
            <span className="meta">至</span>
            <input className="input mono" type="number" min={from} max={total || undefined} value={to} onChange={(event) => setTo(Number(event.target.value))} aria-label="结束章" />
            <span className="meta">共 {total.toLocaleString('zh-CN')} 章</span>
          </div>
          <ul className="range-preview">{range.slice(0, 5).map((chapter) => <li key={chapter.ordinal}><span>{chapter.title}</span><span className="mono meta">{chapter.chars.toLocaleString('zh-CN')} 字</span></li>)}</ul>
          {!valid && total > 0 ? <p className="field-error">范围需在 1–{total} 章之间，且不超过 5 章。</p> : null}
        </div>
        <div className="form-field">
          <span id="run-depth-label">深度</span>
          <div className="depth-options" role="radiogroup" aria-labelledby="run-depth-label">
            {DEPTHS.map((item) => (
              <label key={item.key} className="depth-option" data-checked={depth === item.key} data-testid={`depth-${item.key}`}>
                <input type="radio" name="run-depth" value={item.key} checked={depth === item.key} onChange={() => setDepth(item.key)} />
                <span className="depth-option-label">{item.label}</span>
                <span className="depth-option-text">{item.text}</span>
              </label>
            ))}
          </div>
        </div>
        <dl className="send-facts">
          <dt>将发送</dt><dd>{range.length} 章 · {chars.toLocaleString('zh-CN')} 字原文（由 Agent 按需读取）</dd>
          <dt>模型</dt><dd className="mono">{model.isLoading ? '…' : model.data ? `${model.data.modelId}` : '未配置默认模型'}</dd>
          <dt>预算</dt><dd>{budgetText(RUN_BUDGETS[depth])}</dd>
        </dl>
        {!model.isLoading && !model.data ? <p className="hint-bar">请先到「设置 · 模型来源」配置默认模型。</p> : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={starting}>取消</button>
        <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={starting || !valid || !model.data || !lensKey} data-testid="start-run">{starting ? '正在启动…' : '开始分析'}</button>
      </div>
    </Modal>
  );
}
