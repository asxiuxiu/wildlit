import { useEffect, useState } from 'react';
import { ARTIFACT_KIND_LABELS, OPENING_FIELDS, type ArtifactContent, type Attempt, type Exercise, type OpeningContent, type ProseContent } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api, ApiError } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useGraphUi } from '../graph/state';
import { useUi } from '../store';
import { OpeningForm } from './artifacts/OpeningForm';
import { ProseEditor } from './artifacts/ProseEditor';
import { FeedbackPanel } from './FeedbackPanel';
import { attemptKey, feedbackKey, invalidatePractice, useAttempt, useAttemptDrafts, useExercise, useFeedback } from './data';
import { constraintLines } from './labels';

const errorText = (error: unknown): string => (error instanceof ApiError ? error.message : '操作失败，请重试');
const clock = (iso: string): string => new Date(iso).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 练习页没指定轮次时落到最新一轮 */
export function useCurrentAttemptId(exercise: Exercise | undefined, attemptId: string | undefined): string | undefined {
  return attemptId ?? exercise?.attempts.at(-1)?.id;
}

function charCount(content: ArtifactContent): number {
  const texts = 'fields' in content ? Object.values(content.fields) : content.paragraphs;
  return texts.reduce((sum, text) => sum + text.replace(/\s+/g, '').length, 0);
}

function SaveState({ attempt }: { attempt: Attempt }) {
  const draft = useAttemptDrafts((state) => state.drafts[attempt.id]);
  if (attempt.status !== 'editing') return <span className="save-state" data-state="frozen">第 {attempt.round} 轮已提交 · 只读</span>;
  if (!draft) return null;
  if (draft.error) return <span className="save-state" data-state="error" role="status">没能保存到本地服务，已暂存在本机：{draft.error}</span>;
  if (draft.saving) return <span className="save-state" data-state="saving" role="status">正在保存…</span>;
  if (draft.dirty) return <span className="save-state" data-state="dirty" role="status">{draft.recovered ? '已从本机恢复未保存的内容' : '有未保存的修改'}</span>;
  if (draft.savedAt) return <span className="save-state" data-state="saved" role="status" data-testid="save-state">自动保存于 {clock(draft.savedAt)}</span>;
  return <span className="save-state" data-state="idle">空白作答 · 输入后自动保存</span>;
}

/** 中央：作答区。编辑中可写、自动保存；提交后同一布局只读，反馈可定位到这里 */
export function AttemptPage({ exerciseId, attemptId: requested }: { exerciseId: string; attemptId?: string }) {
  const exercise = useExercise(exerciseId);
  const attemptId = useCurrentAttemptId(exercise.data, requested);
  const attempt = useAttempt(attemptId);
  const load = useAttemptDrafts((state) => state.load);
  const draft = useAttemptDrafts((state) => (attemptId ? state.drafts[attemptId] : undefined));
  const edit = useAttemptDrafts((state) => state.edit);
  const flush = useAttemptDrafts((state) => state.flush);
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);

  useEffect(() => { if (attempt.data) load(attempt.data); }, [attempt.data, load]);
  // 离开作答页（切练习、切导航）时立刻保存，不等防抖
  useEffect(() => () => { if (attemptId) void useAttemptDrafts.getState().flush(attemptId); }, [attemptId]);
  useEffect(() => { setError(null); setConfirming(null); }, [attemptId]);

  if (exercise.isError || attempt.isError) {
    return <div className="page"><div className="empty" role="alert"><p>{errorText(exercise.error ?? attempt.error)}</p><button type="button" className="btn" onClick={() => { void exercise.refetch(); void attempt.refetch(); }}>重试</button></div></div>;
  }
  if (!exercise.data || !attempt.data || (attempt.data.status === 'editing' && !draft)) {
    return <div className="page attempt-page"><div className="list-skeleton">{[40, 90, 90, 70, 90].map((width, index) => <div key={index} className="skeleton" style={{ width: `${width}%`, height: index === 0 ? 16 : 36 }} />)}</div></div>;
  }

  const current = attempt.data;
  const editing = current.status === 'editing';
  const content = editing ? draft!.content : current.content;
  const kind = current.kind;
  const empty = charCount(content) === 0;

  const submit = async (force = false): Promise<void> => {
    if (!editing || submitting || empty) return;
    if (!force && kind === 'opening') {
      const missing = OPENING_FIELDS.filter((field) => !(content as OpeningContent).fields[field.key].trim()).map((field) => field.label);
      if (missing.length > 0) { setConfirming(missing); return; }
    }
    setConfirming(null);
    setSubmitting(true);
    setError(null);
    try {
      await api.submitAttempt(current.id, content);
      useAttemptDrafts.getState().discard(current.id);
      // 先把这一轮改成只读，界面不等重新读取
      queryClient.setQueryData<Attempt>(attemptKey(current.id), { ...current, content, status: 'submitted', submittedAt: new Date().toISOString(), feedbackStatus: 'pending' });
      await queryClient.invalidateQueries({ queryKey: feedbackKey(current.id) });
      invalidatePractice(exerciseId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const onBlur = (): void => { void flush(current.id); };
  const onChange = (next: ArtifactContent): void => edit(current.id, next);

  return (
    <div
      className="page attempt-page"
      data-testid="attempt-page"
      onKeyDown={(event) => { if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void submit(); } }}
    >
      <div className="attempt-head">
        <div>
          <h1>我的{ARTIFACT_KIND_LABELS[kind]}<span className="attempt-round">第 {current.round} 轮</span></h1>
          <p className="meta">由你独立完成，AI 不预填、不改写这里的任何内容。</p>
        </div>
        <SaveState attempt={current} />
        <span className="attempt-drawers">
          <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="sidebar" aria-label="打开目标与限制">要求</button>
          <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="inspector" aria-label="打开反馈">反馈</button>
        </span>
      </div>
      <div className="attempt-body" data-editing={editing}>
        {kind === 'opening'
          ? <OpeningForm content={content as OpeningContent} readOnly={!editing} onChange={onChange} onBlur={onBlur} />
          : <ProseEditor content={content as ProseContent} readOnly={!editing} onChange={onChange} onBlur={onBlur} />}
      </div>
      {editing ? (
        <div className="attempt-foot">
          <span className="meta mono">{charCount(content)} 字</span>
          {error ? <span className="field-error" role="alert">{error}</span> : <span className="meta">提交后这一轮只读；Ctrl+Enter 提交</span>}
          <span className="spacer" />
          <button type="button" className="btn btn-primary" disabled={empty || submitting} onClick={() => void submit()} data-testid="attempt-submit">{submitting ? '正在提交…' : '提交并获取反馈'}</button>
        </div>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="还有字段没填，仍然提交？"
          message={`没填：${confirming.join('、')}。提交后这一轮不能再改，硬性条件会把它们列为未满足。`}
          confirmLabel="仍然提交"
          busy={submitting}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void submit(true)}
        />
      ) : null}
    </div>
  );
}

/** 左侧：目标与限制、来源、各轮 */
export function PracticeSidebar({ exerciseId, attemptId: requested }: { exerciseId: string; attemptId?: string }) {
  const exercise = useExercise(exerciseId);
  const setView = useUi((state) => state.setView);
  const attemptId = useCurrentAttemptId(exercise.data, requested);
  if (!exercise.data) return <div className="sidebar practice-sidebar"><div className="list-skeleton">{[70, 50, 80].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div></div>;
  const { spec, source } = exercise.data;
  const evidence = spec.allowReference ? source.evidence.filter((item) => spec.sourceEvidenceIds.includes(item.id)) : [];
  const openSource = (): void => {
    const nodeId = source.nodeIds[0];
    if (!source.runId || !nodeId || !exercise.data!.bookId) return;
    useGraphUi.setState({ selection: nodeId, inspectorTab: 'practice' });
    setView({ kind: 'analysis', bookId: exercise.data!.bookId, runId: source.runId });
  };
  return (
    <div className="sidebar practice-sidebar" data-testid="practice-sidebar">
      <div className="panel-head"><span>目标与限制</span><button type="button" className="btn-text" onClick={() => setView({ kind: 'practice' })}>全部练习</button></div>
      <div className="practice-sidebar-scroll">
        <p className="practice-title">{exercise.data.title}</p>
        <section className="practice-block">
          <h3>训练目标</h3>
          <p>{spec.goal}</p>
        </section>
        <section className="practice-block">
          <h3>限制</h3>
          <ul className="practice-rules">{constraintLines(spec).map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
        {spec.feedbackFocus.length > 0 ? (
          <section className="practice-block">
            <h3>反馈关注</h3>
            <p className="practice-chips">{spec.feedbackFocus.map((item) => <span key={item} className="practice-chip">{item}</span>)}</p>
          </section>
        ) : null}
        <section className="practice-block">
          <h3>来源</h3>
          <p>{source.label}</p>
          <p className="meta">{source.detail}</p>
          {source.runId ? <button type="button" className="btn-text" onClick={openSource}>回到来源节点</button> : null}
        </section>
        {evidence.length > 0 ? (
          <details className="practice-block practice-reference">
            <summary>参考原书证据 {evidence.length} 条</summary>
            <ul>{evidence.map((item) => <li key={item.id}><span className="meta mono">{item.label}</span><p>{item.quote}</p></li>)}</ul>
          </details>
        ) : null}
        <section className="practice-block">
          <h3>各轮</h3>
          <ol className="practice-rounds">
            {exercise.data.attempts.map((item) => (
              <li key={item.id}>
                <button type="button" className="practice-round" aria-current={item.id === attemptId ? 'true' : undefined} onClick={() => setView({ kind: 'practice', exerciseId, attemptId: item.id })}>
                  <span>第 {item.round} 轮</span>
                  <span className="meta">{item.status === 'editing' ? '作答中' : item.feedbackStatus === 'pending' ? '反馈生成中' : item.feedbackStatus === 'failed' ? '反馈未完成' : '已有反馈'}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

/** 右侧：反馈 */
export function PracticeFeedbackSlot({ exerciseId, attemptId: requested }: { exerciseId: string; attemptId?: string }) {
  const exercise = useExercise(exerciseId);
  const setView = useUi((state) => state.setView);
  const attemptId = useCurrentAttemptId(exercise.data, requested);
  const attempt = useAttempt(attemptId);
  const submitted = attempt.data !== undefined && attempt.data.status !== 'editing';
  const feedback = useFeedback(attemptId, submitted);
  const [retrying, setRetrying] = useState(false);
  const [startingNext, setStartingNext] = useState(false);
  const last = exercise.data?.attempts.at(-1);
  const canStartNext = submitted && last?.id === attemptId;

  useEffect(() => {
    if (feedback.data && feedback.data.status !== 'pending') invalidatePractice(exerciseId);
  }, [feedback.data?.status, feedback.data, exerciseId]);

  const retry = async (): Promise<void> => {
    if (!attemptId) return;
    setRetrying(true);
    try {
      await api.retryFeedback(attemptId);
      await queryClient.invalidateQueries({ queryKey: feedbackKey(attemptId) });
    } finally {
      setRetrying(false);
    }
  };
  const nextRound = async (): Promise<void> => {
    setStartingNext(true);
    try {
      const created = await api.createAttempt(exerciseId);
      await queryClient.invalidateQueries({ queryKey: ['exercise', exerciseId] });
      setView({ kind: 'practice', exerciseId, attemptId: created.attemptId });
    } finally {
      setStartingNext(false);
    }
  };

  return (
    <FeedbackPanel
      kind={attempt.data?.kind ?? exercise.data?.spec.artifactKind ?? 'opening'}
      round={attempt.data?.round ?? 1}
      submitted={submitted}
      feedback={feedback.data}
      loading={submitted && feedback.isLoading}
      retrying={retrying}
      onRetry={() => void retry()}
      onNextRound={canStartNext ? () => void nextRound() : null}
      startingNext={startingNext}
    />
  );
}
