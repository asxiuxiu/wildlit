import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ModelRef, RunBudget, RunDepth, RunSelection } from '@inkframe/shared';
import { ASK_QUOTE_MAX, RUN_BUDGETS } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api, ApiError } from '../lib/api';
import { useChapters, useLensList } from '../graph/data';
import { Term } from '../components/Glossary';
import './StartRunDialog.css';

const DEPTHS: Array<{ key: RunDepth; label: string; text: string }> = [
  { key: 'quick', label: '快速', text: '抓住关键判断，回原文核对依据。' },
  { key: 'deep', label: '深入', text: '多看几种解释与跨章联系。扩大范围前会请你确认。' },
];
const ANSWER_DEPTHS: typeof DEPTHS = [
  { key: 'quick', label: '简答', text: '直接回答，附上原文依据。' },
  { key: 'deep', label: '详答', text: '结合上下文多解释一些，有不同读法时再展开。' },
];

/** 内置镜头在对话框里的顺序与给作者看的一句话说明；自定义镜头排在后面 */
const LENS_ORDER = ['golden3', 'scenes', 'atmosphere', 'outline', 'humanity', 'society', 'theme', 'voice', 'motive', 'omission', 'exchange', 'payoff'];
const LENS_BLURB: Record<string, string> = {
  golden3: '开篇为什么让人想追下去：切入、主角、欲望与困境、首个冲突、期待和章末钩子。适合第 1–3 章。',
  scenes: '每章推进了什么、分成哪几场戏：每场戏的目标、阻碍、转折、结果，以及场景怎么衔接。',
  atmosphere: '看称谓、器物、对话和动作怎样写出生活秩序。拆完可在「语料」视图搜索原文用例。',
};
const SELECTION_EXAMPLES = ['这里是什么意思？', '前后发生了什么？', '现实里也有吗？'];
const CHAPTER_EXAMPLES = ['这几个人是什么关系？', '事情的起因是什么？', '有哪些容易漏掉的线索？'];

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
  selection?: RunSelection;
  defaultDepth?: RunDepth;
  onStarted: (runId: string) => void;
  onCancel: () => void;
}

export function StartRunDialog({ bookId, defaultFrom = 1, defaultTo = 3, defaultLens, reason, defaultQuestion, selection, defaultDepth = 'quick', onStarted, onCancel }: StartRunDialogProps) {
  const chapters = useChapters(bookId);
  const lenses = useLensList();
  const model = useQuery<ModelRef | null>({ queryKey: ['default-model'], queryFn: api.getDefaultModel });
  const directAsk = Boolean(selection || defaultQuestion !== undefined);
  const [asking, setAsking] = useState(directAsk || !!defaultLens?.startsWith('ask:'));
  const [lensKey, setLensKey] = useState(defaultLens);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [depth, setDepth] = useState<RunDepth>(defaultDepth);
  const [question, setQuestion] = useState(defaultQuestion ?? '');
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const ordered = useMemo(() => [...(lenses.data ?? [])].sort((a, b) => {
    const rank = (key: string): number => { const index = LENS_ORDER.indexOf(key); return index === -1 ? LENS_ORDER.length : index; };
    return rank(a.key) - rank(b.key) || a.key.localeCompare(b.key) || b.version - a.version;
  }).filter((lens, i, all) => !lens.builtin || all.findIndex(other => other.key === lens.key) === i), [lenses.data]);
  const [copy, copying] = useState(false);
  const [customName, rename] = useState('');
  const [customQuestion, ask] = useState('');
  const presets = ordered.filter(lens => lens.key !== 'ask');
  const current = asking ? ordered.find(lens => lens.key === 'ask')
    : presets.find(lens => lens.key + ':' + lens.version === lensKey) ?? presets[0];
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
    if (chapters.data?.length) setTo(value => Math.min(value, chapters.data!.length));
  }, [chapters.data]);
  const questionOk = !asking || question.trim().length >= 2;
  const quoteTooLong = !!selection && selection.quote.length > ASK_QUOTE_MAX;

  const total = chapters.data?.length ?? 0;
  const range = useMemo(() => (chapters.data ?? []).filter((chapter) => chapter.ordinal >= from && chapter.ordinal <= to), [chapters.data, from, to]);
  const chars = range.reduce((sum, chapter) => sum + chapter.chars, 0);
  const valid = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= total && to - from < 5;
  const includesSelection = !selection || (from <= selection.chapter && to >= selection.chapter);
  const canStart = !starting && valid && includesSelection && !quoteTooLong && questionOk && !!current && !!model.data;
  const chapterLabel = from === to ? `第 ${from} 章` : `第 ${from}–${to} 章`;

  const start = async (): Promise<void> => {
    if (!canStart || !current || !model.data) return;
    setStarting(true);
    setError(null);
    try {
      const result = await api.createRun({
        bookId, lensKey: current.key, lensVersion: current.version, model: model.data, depth,
        scope: { bookId, chapterFrom: from, chapterTo: to, ...(selection ? { selection } : {}) },
        ...(asking ? { question: question.trim() } : {}),
      });
      onStarted(result.runId);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.message}（${err.code}）` : '连接本地服务失败，请稍后重试。');
      setStarting(false);
    }
  };

  const readingOptions = (
    <>
      <div className="form-field">
        <span>章节范围（最多 5 章）</span>
        <div className="range-row">
          <input className="input mono" type="number" min={1} max={total || undefined} value={from} onChange={(event) => setFrom(Number(event.target.value))} aria-label="起始章" />
          <span className="meta">至</span>
          <input className="input mono" type="number" min={from} max={total || undefined} value={to} onChange={(event) => setTo(Number(event.target.value))} aria-label="结束章" />
          <span className="meta">共 {total.toLocaleString('zh-CN')} 章</span>
        </div>
        <ul className="range-preview">{range.slice(0, 5).map((chapter) => <li key={chapter.ordinal}><span>{chapter.title}</span><span className="mono meta">{chapter.chars.toLocaleString('zh-CN')} 字</span></li>)}</ul>
      </div>
      <div className="form-field">
        <span id="run-depth-label">{asking ? '回答详略' : <Term k="depth">深度</Term>}</span>
        <div className="depth-options" role="radiogroup" aria-labelledby="run-depth-label">
          {(asking ? ANSWER_DEPTHS : DEPTHS).map((item) => (
            <label key={item.key} className="depth-option" data-checked={depth === item.key} data-testid={`depth-${item.key}`}>
              <input type="radio" name="run-depth" value={item.key} checked={depth === item.key} onChange={() => setDepth(item.key)} />
              <span className="depth-option-label">{item.label}</span>
              <span className="depth-option-text">{item.text}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <Modal
      title={selection ? '就这段提问' : directAsk ? '自由提问' : '新建分析'}
      onClose={() => { if (!starting) onCancel(); }}
      initialFocus={directAsk ? '.ask-input' : undefined}
      width={directAsk ? 560 : 640}
      testId="start-run-dialog"
    >
      <div className="modal-body start-run-body">
        {!directAsk && (
          <div className="segmented run-intent" role="group" aria-label="阅读方式">
            <button type="button" className="segment" aria-pressed={!asking} onClick={() => { setAsking(false); setError(null); }}>按拆法分析</button>
            <button type="button" className="segment" aria-pressed={asking} onClick={() => { setAsking(true); setError(null); }} data-testid="lens-ask">自由提问</button>
          </div>
        )}
        {reason && !directAsk ? <p className="hint-bar hint-info" data-testid="start-run-reason">{reason}，确认后才发送。</p> : null}
        {lenses.isError || (lenses.isSuccess && !current) ? (
          <button type="button" className="btn" onClick={() => void lenses.refetch()}>未能加载{asking ? '提问设置' : '拆法'}，重试</button>
        ) : null}
        {asking ? (
          <>
            {selection ? (
              <div className="form-field">
                <span>第 {selection.chapter} 章 · 选中的原文</span>
                <blockquote className="ask-passage" data-testid="ask-passage">{selection.quote}</blockquote>
                {quoteTooLong ? <span className="field-error" role="alert">选段超过 {ASK_QUOTE_MAX.toLocaleString('zh-CN')} 字，请取消后重新选择较短的原文。</span> : null}
              </div>
            ) : null}
            <div className="form-field">
              <label htmlFor="ask-question" className="ask-label">你想弄明白什么？<span className="meta">{question.length} / 300</span></label>
              <textarea
                ref={questionInput}
                className="textarea ask-input"
                id="ask-question"
                rows={3}
                maxLength={300}
                value={question}
                placeholder={selection ? '可以问一个词、一件事，或任何让你好奇的地方。' : '写下你对书中人物、情节或背景的疑问。'}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void start();
                  }
                }}
                data-testid="ask-question"
                autoFocus
              />
              <div className="quick-chips ask-examples">
                {(selection ? SELECTION_EXAMPLES : CHAPTER_EXAMPLES).map(example => (
                  <button key={example} type="button" className="quick-chip" onClick={() => { setQuestion(example); questionInput.current?.focus(); }}>{example}</button>
                ))}
              </div>
              {!questionOk && question.length > 0 ? <span className="field-error">问题至少写两个字。</span> : null}
            </div>
          </>
        ) : (
          <>
            <div className="form-field">
              <span id="run-lens-label">选一种<Term k="lens">拆法</Term></span>
              <div className="lens-options" role="radiogroup" aria-labelledby="run-lens-label">
                {presets.map((lens) => {
                  const value = `${lens.key}:${lens.version}`;
                  return (
                    <label key={value} className="depth-option lens-option" data-checked={current?.id === lens.id} data-testid={`lens-${lens.key}`}>
                      <input type="radio" name="run-lens" value={value} checked={current?.id === lens.id} onChange={() => { setLensKey(value); copying(false); }} />
                      <span className="depth-option-label">{lens.name}{lens.builtin ? null : <span className="meta"> · v{lens.version}</span>}</span>
                    </label>
                  );
                })}
                {lenses.isLoading ? <div className="skeleton" style={{ height: 56 }} /> : null}
              </div>
            </div>
            {current && <div className="meta lens-description">
              <span>{LENS_BLURB[current.key] ?? spec?.description}</span>
              <details><summary>查看阅读问题与版本 · v{current.version}</summary>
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
              </details>
            </div>}
          </>
        )}
        {asking ? (
          <details className="ask-options">
            <summary>调整范围与详略 · {depth === 'quick' ? '简答' : '详答'}</summary>
            <div className="ask-options-body">
              {readingOptions}
              <div className="meta"><Term k="token">额度</Term> · {budgetText(RUN_BUDGETS[depth])}</div>
            </div>
          </details>
        ) : readingOptions}
        {chapters.isError ? <button type="button" className="btn" onClick={() => void chapters.refetch()}>未能加载章节，重试</button> : null}
        {!valid && total > 0 ? <p className="field-error">范围需在 1–{total} 章之间，且不超过 5 章。</p> : null}
        {!includesSelection && selection ? <p className="field-error" role="alert">范围需要包含所选原文所在的第 {selection.chapter} 章。</p> : null}
        <dl className="send-facts">
          <dt>将发送</dt>
          <dd>{chapters.isLoading ? '正在读取章节…' : !valid || !includesSelection ? '请确认章节范围' : (
            <>{asking ? selection ? '你的问题、选段和' : '你的问题和' : ''}{chapterLabel}原文（共 {chars.toLocaleString('zh-CN')} 字，按需读取）</>
          )}</dd>
          <dt>模型</dt><dd className="mono">{model.isLoading ? '…' : model.data?.modelId ?? '未配置默认模型'}</dd>
          {!asking && <><dt><Term k="token">额度</Term></dt><dd>{budgetText(RUN_BUDGETS[depth])}</dd></>}
        </dl>
        {model.isError ? <button type="button" className="btn" onClick={() => void model.refetch()}>未能读取模型设置，重试</button>
          : !model.isLoading && !model.data ? <p className="hint-bar">请先到「设置 · 模型来源」配置默认模型。</p> : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={starting}>取消</button>
        <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={!canStart} data-testid="start-run">{starting ? '正在发送…' : asking ? '发送问题' : '开始分析'}</button>
      </div>
    </Modal>
  );
}
