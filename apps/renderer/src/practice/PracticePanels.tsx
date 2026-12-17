import { Capture } from '../collection/Editor';
import { useEffect, useRef, useState } from 'react';
import { REVIEW_MAX, type ArtifactVersion, type Exercise } from '@inkframe/shared';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useGraphUi } from '../graph/state';
import { useUi } from '../store';
import { FeedbackPanel } from './FeedbackPanel';
import { ChangeList } from './ComparePage';
import { STATUS_LABELS, useCurrentAttemptId } from './AttemptPage';
import { errorText, newRoundBlocker, usePracticeActions } from './actions';
import { attemptKey, invalidatePractice, useAttempt, useExercise, useFeedback, useVersion, useVersions } from './data';
import { constraintLines } from './labels';
import { openMethodEditor } from '../methods/data';

const clock = (iso: string): string => new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export interface PracticeLocation { exerciseId: string; attemptId?: string; versionId?: string; compare?: { left: string; right: string } }

/** 版本轨：按轮分组，最新一轮在上；每轮下列出定稿版本、各次提交和自动保存恢复点 */
function VersionRail({ exercise, location }: { exercise: Exercise; location: PracticeLocation }) {
  const setView = useUi((state) => state.setView);
  const versions = useVersions(exercise.id);
  const currentAttempt = useCurrentAttemptId(exercise, location.attemptId);
  const byAttempt = new Map<string, ArtifactVersion[]>();
  for (const version of versions.data ?? []) byAttempt.set(version.attemptId, [...(byAttempt.get(version.attemptId) ?? []), version]);
  const open = (attemptId: string): void => setView({ kind: 'practice', exerciseId: exercise.id, attemptId });
  return (
    <section className="practice-block" aria-label="版本">
      <h3>版本</h3>
      <ol className="version-rail" data-testid="version-rail">
        {[...exercise.attempts].reverse().map((attempt) => {
          const own = [...(byAttempt.get(attempt.id) ?? [])].reverse();
          const active = !location.versionId && !location.compare && attempt.id === currentAttempt;
          return (
            <li key={attempt.id} className="version-round">
              <button type="button" className="version-row version-row-round" aria-current={active ? 'true' : undefined} onClick={() => open(attempt.id)} data-testid={`round-${attempt.round}`}>
                <span className="version-dot" data-status={attempt.status} aria-hidden="true" />
                <span className="version-name">第 {attempt.round} 轮{attempt.status === 'editing' ? ' · 当前草稿' : ''}</span>
                <span className="version-state" data-status={attempt.status}>{STATUS_LABELS[attempt.status]}</span>
              </button>
              {attempt.status === 'editing' && attempt.autosavedAt ? (
                <button type="button" className="version-row version-row-sub" onClick={() => open(attempt.id)} title="自动保存只保留最近一份，提交或定稿后成为版本">
                  <span className="version-dot" data-kind="autosave" aria-hidden="true" />
                  <span className="version-name">自动保存恢复点</span>
                  <span className="meta mono">{clock(attempt.autosavedAt)}</span>
                </button>
              ) : null}
              {own.map((version) => (
                <button key={version.id} type="button" className="version-row version-row-sub" aria-current={location.versionId === version.id ? 'true' : undefined} onClick={() => setView({ kind: 'practice', exerciseId: exercise.id, attemptId: attempt.id, versionId: version.id })} data-testid={`version-${attempt.round}-${version.seq}`}>
                  <span className="version-dot" data-kind={version.frozen ? 'frozen' : 'submit'} aria-hidden="true" />
                  <span className="version-name">{version.label}</span>
                  <span className="meta mono">{clock(version.createdAt)}</span>
                </button>
              ))}
            </li>
          );
        })}
      </ol>
      {(versions.data?.length ?? 0) > 0 ? (
        <button type="button" className="btn-text" aria-pressed={location.compare !== undefined} onClick={() => setView({ kind: 'practice', exerciseId: exercise.id, compare: { left: '', right: '' } })} data-testid="rail-compare">比较两个版本</button>
      ) : null}
    </section>
  );
}

/** 左侧：目标与限制、来源、版本 */
export function PracticeSidebar(location: PracticeLocation) {
  const exercise = useExercise(location.exerciseId);
  const setView = useUi((state) => state.setView);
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
        <p className="practice-title">{exercise.data.title}{exercise.data.status === 'closed' ? <span className="practice-closed-pill">已结束</span> : null}</p>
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
          {spec.reflectionId && <button type="button" className="btn-text" onClick={() => setView({ kind: 'collection', id: spec.reflectionId, back: useUi.getState().view })}>回到我的积累</button>}
          {source.runId ? <button type="button" className="btn-text" onClick={openSource}>回到来源卡片</button> : null}
        </section>
        {evidence.length > 0 ? (
          <details className="practice-block practice-reference">
            <summary>参考原书证据 {evidence.length} 条</summary>
            <ul>{evidence.map((item) => <li key={item.id}><span className="meta mono">{item.label}</span><p>{item.quote}</p></li>)}</ul>
          </details>
        ) : null}
        <VersionRail exercise={exercise.data} location={location} />
      </div>
    </div>
  );
}

/** 可选复盘（PRAC-074）：不阻断提交与重写；失焦或停顿 1.5 秒后保存 */
function ReviewBox({ attemptId, initial }: { attemptId: string; initial: string }) {
  const [body, setBody] = useState(initial);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const saved = useRef(initial);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => { setBody(initial); saved.current = initial; setState('idle'); }, [attemptId, initial]);
  const save = async (text: string): Promise<void> => {
    window.clearTimeout(timer.current);
    if (text === saved.current) return;
    setState('saving');
    try {
      await api.writeReview(attemptId, text);
      saved.current = text;
      setState('saved');
      void queryClient.invalidateQueries({ queryKey: attemptKey(attemptId) });
    } catch {
      setState('error');
    }
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <details className="review-box" open={initial !== '' || undefined}>
      <summary>复盘（可选）<span className="meta">{state === 'saving' ? '正在保存…' : state === 'saved' ? '已保存' : state === 'error' ? '没保存上，稍后再试' : '不影响提交与重写'}</span></summary>
      <textarea
        className="input review-input"
        value={body}
        maxLength={REVIEW_MAX}
        placeholder="这一轮学到了什么、下一轮想换什么做法。只给自己看。"
        onChange={(event) => { const next = event.target.value; setBody(next); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(next), 1500); }}
        onBlur={() => void save(body)}
        data-testid="review-input"
      />
      <div className="review-actions">
        {body.trim() && state !== 'error' && state !== 'saving' && saved.current === body && <Capture kind="review" id={attemptId} />}
        <button type="button" className="btn btn-sm" disabled={!body.trim()} onClick={async () => { await save(body); openMethodEditor({ source: { kind: 'review', id: attemptId } }); }} data-testid="review-save-method">存为方法</button>
      </div>
    </details>
  );
}

/** 右侧：反馈（作答或回看某个版本）、下一步、复盘；比较时是变化清单 */
export function PracticeFeedbackSlot(location: PracticeLocation) {
  const { exerciseId } = location;
  const exercise = useExercise(exerciseId);
  const attemptId = useCurrentAttemptId(exercise.data, location.attemptId);
  const attempt = useAttempt(location.compare ? undefined : attemptId);
  const versions = useVersions(exerciseId);
  const version = useVersion(location.versionId);
  const hasVersions = (attempt.data?.versionCount ?? 0) > 0;
  const feedback = useFeedback(attemptId, !location.compare && hasVersions, location.versionId);
  const actions = usePracticeActions(exerciseId);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (feedback.data && feedback.data.status !== 'pending') invalidatePractice(exerciseId);
  }, [feedback.data?.status, feedback.data, exerciseId]);

  if (location.compare) return <ChangeList exerciseId={exerciseId} compare={location.compare} />;

  const retry = async (): Promise<void> => {
    if (!attemptId) return;
    setRetrying(true);
    try {
      await api.retryFeedback(attemptId);
      await actions.refreshFeedback(attemptId);
    } catch (error) {
      useUi.getState().showToast({ message: errorText(error) });
    } finally {
      setRetrying(false);
    }
  };

  const current = attempt.data;
  const feedbackVersion = versions.data?.find((item) => item.id === feedback.data?.versionId);
  const blocker = newRoundBlocker(exercise.data);
  const latest = exercise.data?.attempts.at(-1)?.id === attemptId;
  const notice = location.versionId && version.data
    ? `回看第 ${version.data.round} 轮 · ${version.data.label}${version.data.frozen ? '：定稿版本没有单独的反馈' : '的反馈'}`
    : current?.status === 'editing' && feedbackVersion
      ? `这是第 ${current.round} 轮${feedbackVersion.label}的反馈；之后的修改要再次提交才有新反馈`
      : null;

  const footer = current && !location.versionId && current.status !== 'editing' && latest && exercise.data?.status !== 'closed' ? (
    <div className="feedback-actions">
      <p className="meta">要不要改、往哪改由你决定：可以继续修改本轮、基于本轮重写，或空白再练一次。</p>
      <div className="feedback-action-row">
        <button type="button" className="btn" onClick={() => void actions.blankRound()} disabled={actions.busy !== null || blocker !== null} data-testid="next-round">{actions.busy === 'blank' ? '正在准备…' : `空白再练（第 ${current.round + 1} 轮）`}</button>
      </div>
    </div>
  ) : null;

  return (
    <div className="practice-feedback-slot">
      <FeedbackPanel
        kind={current?.kind ?? exercise.data?.spec.artifactKind ?? 'opening'}
        round={version.data?.round ?? current?.round ?? 1}
        submitted={hasVersions && !(location.versionId && version.data?.frozen)}
        feedback={feedback.data}
        loading={hasVersions && feedback.isLoading}
        retrying={retrying}
        onRetry={() => void retry()}
        notice={notice}
        emptyText={location.versionId && version.data?.frozen ? '定稿版本没有单独的反馈：反馈挂在各次提交上。' : undefined}
        footer={footer}
        sceneIds={(() => { const content = version.data?.content ?? current?.content; return content && 'scenes' in content ? content.scenes.map((scene) => scene.id) : undefined; })()}
      />
      {current && !location.versionId ? <ReviewBox attemptId={current.id} initial={current.review ?? ''} /> : null}
    </div>
  );
}
