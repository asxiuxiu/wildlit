import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ModelRef, RunBudget, RunDepth } from '@inkframe/shared';
import { RUN_BUDGETS } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api, ApiError } from '../lib/api';
import { useChapters } from '../graph/data';
import { Term } from '../components/Glossary';

const DEPTHS: Array<{ key: RunDepth; label: string; text: string }> = [
  { key: 'quick', label: '快速', text: '抓住关键判断，回原文核对依据。' },
  { key: 'deep', label: '深入', text: '多看几种解释与跨章联系。扩大范围前会请你确认。' },
];

/** 内置镜头在对话框里的顺序与给作者看的一句话说明；自定义镜头排在后面 */
const LENS_ORDER = ['golden3', 'scenes', 'atmosphere', 'outline', 'humanity', 'society', 'theme', 'voice', 'motive', 'omission', 'exchange', 'payoff', 'ask'];
const LENS_BLURB: Record<string, string> = {
  golden3: '开篇为什么让人想追下去：切入、主角、欲望与困境、首个冲突、期待和章末钩子。适合第 1–3 章。',
  scenes: '每章推进了什么、分成哪几场戏：每场戏的目标、阻碍、转折、结果，以及场景怎么衔接。',
  ask: '用你自己的话提一个问题，比如「这段日常为什么不水」，AI 读完原文后用几条带证据的发现回答。',
  atmosphere: '看称谓、器物、对话和动作怎样写出生活秩序。拆完可在「语料」视图搜索原文用例。',
};
const ASK_EXAMPLES = ['这段日常为什么不显得水？', '如果由沉默的那个人讲，会有什么不同？', '这条规矩保护了谁？'];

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
  /** 自由提问的预填问题 */
  defaultQuestion?: string;
  onStarted: (runId: string) => void;
  onCancel: () => void;
}

export function StartRunDialog({ bookId, defaultFrom = 1, defaultTo = 3, defaultLens, reason, defaultQuestion, onStarted, onCancel }: StartRunDialogProps) {
  const chapters = useChapters(bookId);
  const lenses = useQuery({ queryKey: ['lens'], queryFn: async () => { await api.seedBuiltinLens(); return api.listLens(); }, staleTime: 60_000 });
  const model = useQuery<ModelRef | null>({ queryKey: ['default-model'], queryFn: api.getDefaultModel });
  const [lensKey, setLensKey] = useState<string | null>(null);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [depth, setDepth] = useState<RunDepth>('quick');
  const [question, setQuestion] = useState(defaultQuestion ?? '');
  const ordered = useMemo(() => [...(lenses.data ?? [])].sort((a, b) => {
    const rank = (key: string): number => { const index = LENS_ORDER.indexOf(key); return index === -1 ? LENS_ORDER.length : index; };
    return rank(a.key) - rank(b.key) || a.key.localeCompare(b.key) || b.version - a.version;
  }).filter((lens, i, all) => !lens.builtin || all.findIndex(other => other.key === lens.key) === i), [lenses.data]);
  const [copy, copying] = useState(false);
  const [customName, rename] = useState('');
  const [customQuestion, ask] = useState('');
  const current = ordered.find(lens => lens.key + ':' + lens.version === lensKey);
  const spec = current?.spec as { questions?: string[]; description?: string } | undefined;
  async function saveCopy(newVersion: boolean) {
    if (!current) return;
    setError(null);
    try {
      const result = await api.saveLens({ sourceId:current.id, name:customName, question:customQuestion, newVersion });
      await lenses.refetch();
      setLensKey(result.key + ':' + result.version);
      copying(false);
    } catch { setError('保存拆法失败。请确认问题完整，或刷新后选择最新版本。'); }
  }
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (lensKey || !ordered[0]) return;
    const preferred = defaultLens && ordered.some((lens) => `${lens.key}:${lens.version}` === defaultLens) ? defaultLens : null;
    setLensKey(preferred ?? `${ordered[0].key}:${ordered[0].version}`);
  }, [ordered, lensKey, defaultLens]);
  useEffect(() => {
    if (chapters.data?.length) setTo(value => Math.min(value, chapters.data!.length));
  }, [chapters.data]);
  const asking = lensKey?.startsWith('ask:') ?? false;
  const questionOk = !asking || question.trim().length >= 2;

  const total = chapters.data?.length ?? 0;
  const range = useMemo(() => (chapters.data ?? []).filter((chapter) => chapter.ordinal >= from && chapter.ordinal <= to), [chapters.data, from, to]);
  const chars = range.reduce((sum, chapter) => sum + chapter.chars, 0);
  const valid = total > 0 && from >= 1 && to >= from && to <= total && to - from < 5;

  const start = async (): Promise<void> => {
    if (!lensKey || !model.data || !valid || !questionOk) return;
    const [key, version] = lensKey.split(':');
    setStarting(true);
    setError(null);
    try {
      const result = await api.createRun({ bookId, lensKey: key!, lensVersion: Number(version), scope: { bookId, chapterFrom: from, chapterTo: to }, model: model.data, depth, ...(asking ? { question: question.trim() } : {}) });
      onStarted(result.runId);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.message}（${err.code}）` : '启动失败');
      setStarting(false);
    }
  };

  return (
    <Modal title="开始拆书分析" onClose={onCancel} width={640} testId="start-run-dialog">
      <div className="modal-body">
        {reason ? <p className="hint-bar hint-info" data-testid="start-run-reason">{reason}：已预选拆法与章节，确认后才开始。</p> : null}
        <div className="form-field">
          <span id="run-lens-label">选一种<Term k="lens">拆法</Term></span>
          <div className="lens-options" role="radiogroup" aria-labelledby="run-lens-label">
            {ordered.map((lens) => {
              const value = `${lens.key}:${lens.version}`;
              return (
                <label key={value} className="depth-option lens-option" data-checked={lensKey === value} data-testid={`lens-${lens.key}`}>
                  <input type="radio" name="run-lens" value={value} checked={lensKey === value} onChange={() => { setLensKey(value); copying(false); }} />
                  <span className="depth-option-label">{lens.name}{lens.builtin ? null : <span className="meta"> · v{lens.version}</span>}</span>
                </label>
              );
            })}
            {lenses.isError ? <button type="button" className="btn" onClick={() => void lenses.refetch()}>未能加载拆法，重试</button> : null}
            {lenses.isLoading ? <div className="skeleton" style={{ height: 56 }} /> : null}
          </div>
        </div>
        {current && <div className="meta lens-description">
          <span>{LENS_BLURB[current.key] ?? spec?.description}</span>
          {!asking && <details><summary>查看阅读问题与版本 · v{current.version}</summary>
            {spec?.questions?.map(q => <p key={q}>{q}</p>)}
            {!copy ? <button type="button" className="btn-text" onClick={() => { rename((current.name + (current.builtin ? ' · 我的读法' : '')).slice(0,40)); ask(spec?.questions?.[0] ?? ''); copying(true); }}>复制并调整问题</button> :
              <div className="ink-flow">
                <input aria-label="拆法名称" className="input" value={customName} onChange={e => rename(e.target.value)} maxLength={40} />
                <textarea aria-label="阅读问题" className="textarea" rows={2} value={customQuestion} onChange={e => ask(e.target.value)} maxLength={500} />
                <div className="ink-actions">
                  <button type="button" className="btn" disabled={!customName.trim() || customQuestion.trim().length<2} onClick={() => void saveCopy(false)}>另存为新拆法</button>
                  {!current.builtin && <button type="button" className="btn" onClick={() => void saveCopy(true)}>保存新版本</button>}
                  <button type="button" className="btn-text" onClick={() => copying(false)}>取消修改</button>
                </div>
              </div>}
          </details>}
        </div>}
        {asking ? (
          <label className="form-field">
            <span>你想弄明白什么？</span>
            <textarea
              className="input ask-input"
              rows={2}
              maxLength={300}
              value={question}
              placeholder="用自己的话写，不必用术语"
              onChange={(event) => setQuestion(event.target.value)}
              data-testid="ask-question"
              autoFocus
            />
            <span className="quick-chips ask-examples">
              {ASK_EXAMPLES.map((example) => <button key={example} type="button" className="quick-chip" onClick={() => setQuestion(example)}>{example}</button>)}
            </span>
            {!questionOk && question.length > 0 ? <span className="field-error">问题至少写两个字。</span> : null}
          </label>
        ) : null}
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
          <span id="run-depth-label"><Term k="depth">深度</Term></span>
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
          <dt>将发送</dt><dd>{range.length} 章 · {chars.toLocaleString('zh-CN')} 字原文（AI 按需读取，不会超出这个范围）</dd>
          <dt>模型</dt><dd className="mono">{model.isLoading ? '…' : model.data ? `${model.data.modelId}` : '未配置默认模型'}</dd>
          <dt><Term k="token">额度</Term></dt><dd>{budgetText(RUN_BUDGETS[depth])}</dd>
        </dl>
        {!model.isLoading && !model.data ? <p className="hint-bar">请先到「设置 · 模型来源」配置默认模型。</p> : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={starting}>取消</button>
        <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={starting || !valid || !model.data || !lensKey || !questionOk} data-testid="start-run">{starting ? '正在启动…' : '开始分析'}</button>
      </div>
    </Modal>
  );
}
