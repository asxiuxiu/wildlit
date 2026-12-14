import { modifier } from '../lib/shortcut';
import { useEffect, useState } from 'react';
import { ARTIFACT_KIND_LABELS, OPENING_FIELDS, type ArtifactContent, type Attempt, type Exercise, type OpeningContent, type ProseContent, type SceneListContent } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi } from '../store';
import { OpeningForm } from './artifacts/OpeningForm';
import { ProseEditor } from './artifacts/ProseEditor';
import { SceneListForm } from './artifacts/SceneListForm';
import { errorText, newRoundBlocker, usePracticeActions } from './actions';
import { attemptKey, feedbackKey, invalidatePractice, useAttempt, useAttemptDrafts, useExercise, useVersions } from './data';

const clock = (iso: string): string => new Date(iso).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 练习页没指定轮次时落到最新一轮 */
export function useCurrentAttemptId(exercise: Exercise | undefined, attemptId: string | undefined): string | undefined {
  return attemptId ?? exercise?.attempts.at(-1)?.id;
}

export function charCount(content: ArtifactContent): number {
  const texts = 'fields' in content ? Object.values(content.fields) : 'scenes' in content ? content.scenes.flatMap((scene) => [scene.title, scene.goal, scene.obstacle, scene.turn, scene.result, scene.link]) : content.paragraphs;
  return texts.reduce((sum, text) => sum + text.replace(/\s+/g, '').length, 0);
}

export const STATUS_LABELS: Record<Attempt['status'], string> = { editing: '编辑中', submitted: '已提交', frozen: '已定稿', closed: '已关闭' };

function SaveState({ attempt }: { attempt: Attempt }) {
  const draft = useAttemptDrafts((state) => state.drafts[attempt.id]);
  if (attempt.status !== 'editing') return <span className="save-state" data-state="frozen" data-testid="attempt-state">第 {attempt.round} 轮{STATUS_LABELS[attempt.status]} · 只读</span>;
  if (!draft) return null;
  if (draft.error) return <span className="save-state" data-state="error" role="status">没能保存到本地服务，已暂存在本机：{draft.error}</span>;
  if (draft.saving) return <span className="save-state" data-state="saving" role="status">正在保存…</span>;
  if (draft.dirty) return <span className="save-state" data-state="dirty" role="status">{draft.recovered ? '已从本机恢复未保存的内容' : '有未保存的修改'}</span>;
  if (draft.savedAt) return <span className="save-state" data-state="saved" role="status" data-testid="save-state">自动保存于 {clock(draft.savedAt)}</span>;
  return <span className="save-state" data-state="idle">{attempt.baseVersionId || attempt.versionCount > 0 ? '输入后自动保存' : '空白作答 · 输入后自动保存'}</span>;
}

export function ArtifactBody({ kind, content, readOnly, onChange, onBlur }: { kind: Attempt['kind']; content: ArtifactContent; readOnly: boolean; onChange?: (next: ArtifactContent) => void; onBlur?: () => void }) {
  const noop = (): void => undefined;
  if (kind === 'opening') return <OpeningForm content={content as OpeningContent} readOnly={readOnly} onChange={onChange ?? noop} onBlur={onBlur ?? noop} />;
  if (kind === 'scene_list') return <SceneListForm content={content as SceneListContent} readOnly={readOnly} onChange={onChange ?? noop} onBlur={onBlur ?? noop} />;
  return <ProseEditor content={content as ProseContent} readOnly={readOnly} onChange={onChange ?? noop} onBlur={onBlur ?? noop} />;
}

type Pending = { kind: 'submit'; missing: string[] } | { kind: 'freeze' } | { kind: 'close' };

/** 中央：作答区。编辑中可写、自动保存；提交、定稿、关闭后同一布局只读，反馈可定位到这里 */
export function AttemptPage({ exerciseId, attemptId: requested }: { exerciseId: string; attemptId?: string }) {
  const exercise = useExercise(exerciseId);
  const attemptId = useCurrentAttemptId(exercise.data, requested);
  const attempt = useAttempt(attemptId);
  const load = useAttemptDrafts((state) => state.load);
  const draft = useAttemptDrafts((state) => (attemptId ? state.drafts[attemptId] : undefined));
  const edit = useAttemptDrafts((state) => state.edit);
  const flush = useAttemptDrafts((state) => state.flush);
  const [pending, setPending] = useState<Pending | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setStatus = useUi((state) => state.setStatus);
  const setView = useUi((state) => state.setView);
  const actions = usePracticeActions(exerciseId);
  const versions = useVersions(exerciseId);
  useEffect(() => { setStatus({ left: '练习 · 本地工作区' }); }, [setStatus]);

  useEffect(() => { if (attempt.data) load(attempt.data); }, [attempt.data, load]);
  // 离开作答页（切练习、切导航）时立刻保存，不等防抖
  useEffect(() => () => { if (attemptId) void useAttemptDrafts.getState().flush(attemptId); }, [attemptId]);
  useEffect(() => { setError(null); setPending(null); }, [attemptId]);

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
  const exerciseClosed = exercise.data.status === 'closed';
  const blocker = newRoundBlocker(exercise.data);
  const latest = exercise.data.attempts.at(-1)?.id === current.id;
  /** 这一轮自己的最新版本：重写从它复制，而不是从最新一轮 */
  const ownVersion = versions.data?.filter((version) => version.attemptId === current.id).at(-1)?.id;

  const submit = async (force = false): Promise<void> => {
    if (!editing || submitting || empty) return;
    if (!force && kind === 'opening') {
      const missing = OPENING_FIELDS.filter((field) => !(content as OpeningContent).fields[field.key].trim()).map((field) => field.label);
      if (missing.length > 0) { setPending({ kind: 'submit', missing }); return; }
    }
    setPending(null);
    setSubmitting(true);
    setError(null);
    try {
      await api.submitAttempt(current.id, content);
      useAttemptDrafts.getState().discard(current.id);
      // 先把这一轮改成已提交，界面不等重新读取
      queryClient.setQueryData<Attempt>(attemptKey(current.id), { ...current, content, status: 'submitted', autosavedAt: null, submittedAt: new Date().toISOString(), feedbackStatus: 'pending', versionCount: current.versionCount + 1 });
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
  const compareWithPrevious = (): void => setView({ kind: 'practice', exerciseId, compare: { left: '', right: `attempt:${current.id}` } });

  return (
    <div
      className="page attempt-page"
      data-testid="attempt-page"
      data-status={current.status}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey)) return;
        if (event.key === 'Enter') { event.preventDefault(); void submit(); }
        if (event.key.toLowerCase() === 's') { event.preventDefault(); if (editing) void flush(current.id); }
      }}
    >
      <div className="attempt-head">
        <div>
          <h1>我的{ARTIFACT_KIND_LABELS[kind]}<span className="attempt-round">第 {current.round} 轮</span></h1>
          <p className="meta">{current.baseVersionId ? '初值复制自你之前的版本；AI 不预填、不改写这里的任何内容。' : '由你独立完成，AI 不预填、不改写这里的任何内容。'}</p>
        </div>
        <SaveState attempt={current} />
        <span className="attempt-tools">
          {exercise.data.attempts.length > 1 || current.versionCount > 0 ? <button type="button" className="btn btn-sm" onClick={compareWithPrevious} data-testid="open-compare">比较版本</button> : null}
          {!exerciseClosed ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPending({ kind: 'close' })} data-testid="close-exercise">结束练习</button> : null}
          <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="sidebar" aria-label="打开目标与限制">要求</button>
          <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="inspector" aria-label="打开反馈">反馈</button>
        </span>
      </div>
      <div className="attempt-body" data-editing={editing}>
        <ArtifactBody kind={kind} content={content} readOnly={!editing} onChange={onChange} onBlur={onBlur} />
      </div>
      <div className="attempt-foot" data-testid="attempt-foot">
        {editing ? (
          <>
            <span className="meta mono">{charCount(content)} 字</span>
            {error ? <span className="field-error" role="alert">{error}</span> : <span className="meta">{current.versionCount > 0 ? `再次提交会生成第 ${current.versionCount + 1} 个版本` : '提交后可以继续修改或定稿'}；{modifier}+Enter 提交</span>}
            <span className="spacer" />
            <button type="button" className="btn" disabled={empty || submitting || actions.busy !== null} onClick={() => setPending({ kind: 'freeze' })} title="定稿后这一轮只读；要再改，基于它新建一轮。提交则可以继续修改" data-testid="attempt-freeze">定稿本轮</button>
            <button type="button" className="btn btn-primary" disabled={empty || submitting} onClick={() => void submit()} data-testid="attempt-submit">{submitting ? '正在提交…' : '提交并获取反馈'}</button>
          </>
        ) : current.status === 'submitted' ? (
          <>
            <span className="meta">第 {current.round} 轮已提交 · 要不要改、往哪改由你决定</span>
            <span className="spacer" />
            <button type="button" className="btn" disabled={actions.busy !== null} onClick={() => void actions.reopen(current)} data-testid="attempt-reopen">{actions.busy === 'reopen' ? '正在打开…' : '继续修改本轮'}</button>
            <button type="button" className="btn" disabled={actions.busy !== null} onClick={() => setPending({ kind: 'freeze' })} title="定稿后这一轮只读；要再改，基于它新建一轮。提交则可以继续修改" data-testid="attempt-freeze">定稿本轮</button>
            <button type="button" className="btn btn-primary" disabled={actions.busy !== null || blocker !== null} title={blocker ?? undefined} onClick={() => void actions.rewrite(ownVersion)} data-testid="attempt-rewrite">{actions.busy === 'rewrite' ? '正在准备…' : '基于本轮重写'}</button>
          </>
        ) : (
          <>
            <span className="meta" data-testid="attempt-readonly-note">
              {exerciseClosed ? '练习已结束 · 只读' : current.status === 'frozen' ? `第 ${current.round} 轮已定稿 · 完整快照不可修改，要改请基于它新建一轮` : `第 ${current.round} 轮已关闭 · 只读`}
            </span>
            <span className="spacer" />
            {!latest && exercise.data.attempts.at(-1) ? <button type="button" className="btn" onClick={() => setView({ kind: 'practice', exerciseId, attemptId: exercise.data!.attempts.at(-1)!.id })}>回到第 {exercise.data.attempts.at(-1)!.round} 轮</button> : null}
            {!exerciseClosed ? <button type="button" className="btn btn-primary" disabled={actions.busy !== null || blocker !== null} title={blocker ?? undefined} onClick={() => void actions.rewrite(ownVersion)} data-testid="attempt-rewrite">{actions.busy === 'rewrite' ? '正在准备…' : '基于本轮重写'}</button> : null}
          </>
        )}
      </div>
      {pending?.kind === 'submit' ? (
        <ConfirmDialog
          title="还有字段没填，仍然提交？"
          message={`没填：${pending.missing.join('、')}。硬性条件会把它们列为未满足；提交后仍可以继续修改。`}
          confirmLabel="仍然提交"
          busy={submitting}
          onCancel={() => setPending(null)}
          onConfirm={() => void submit(true)}
        />
      ) : null}
      {pending?.kind === 'freeze' ? (
        <ConfirmDialog
          title={`定稿第 ${current.round} 轮？`}
          message={`保存${editing ? '当前内容' : '最近一次提交的内容'}为完整快照。定稿后这一轮只读；要再改，基于它新建一轮。`}
          confirmLabel="定稿"
          busy={actions.busy === 'freeze'}
          onCancel={() => setPending(null)}
          onConfirm={() => { void actions.freeze(current, editing ? content : undefined).then(() => setPending(null)); }}
        />
      ) : null}
      {pending?.kind === 'close' ? (
        <ConfirmDialog
          title="结束这个练习？"
          message="所有轮次、版本和反馈都保留为只读，可以随时回看和比较；之后不能再写新的一轮。"
          confirmLabel="结束练习"
          busy={actions.busy === 'close'}
          onCancel={() => setPending(null)}
          onConfirm={() => { void actions.close().then(() => setPending(null)); }}
        />
      ) : null}
    </div>
  );
}
