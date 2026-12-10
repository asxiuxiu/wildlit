import { ARTIFACT_KIND_LABELS } from '@inkframe/shared';
import { useUi } from '../store';
import { ArtifactBody } from './AttemptPage';
import { errorText, newRoundBlocker, usePracticeActions } from './actions';
import { useExercise, useVersion } from './data';

const when = (iso: string): string => new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** 回看旧版：完整快照，只读（S6 验收 3）；可与当前比较、基于它新建一轮 */
export function VersionView({ exerciseId, versionId }: { exerciseId: string; versionId: string }) {
  const exercise = useExercise(exerciseId);
  const version = useVersion(versionId);
  const setView = useUi((state) => state.setView);
  const actions = usePracticeActions(exerciseId);
  if (version.isError) return <div className="page"><div className="empty" role="alert"><p>{errorText(version.error)}</p><button type="button" className="btn" onClick={() => void version.refetch()}>重试</button></div></div>;
  if (!version.data || !exercise.data) return <div className="page attempt-page"><div className="list-skeleton">{[40, 90, 90, 70].map((width, index) => <div key={index} className="skeleton" style={{ width: `${width}%`, height: index === 0 ? 16 : 36 }} />)}</div></div>;
  const data = version.data;
  const latest = exercise.data.attempts.at(-1);
  const blocker = newRoundBlocker(exercise.data);
  const againstCurrent = latest ? (latest.status === 'editing' ? `attempt:${latest.id}` : '') : '';
  return (
    <div className="page attempt-page version-view" data-testid="version-view" data-frozen={data.frozen}>
      <div className="attempt-head">
        <div>
          <h1>我的{ARTIFACT_KIND_LABELS[data.kind]}<span className="attempt-round">第 {data.round} 轮 · {data.label}</span></h1>
          <p className="meta">{data.frozen ? '冻结快照' : '提交时的完整快照'} · {when(data.createdAt)} · 不可修改</p>
        </div>
        <span className="save-state" data-state="frozen">回看 · 只读</span>
        <span className="attempt-tools">
          <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="sidebar" aria-label="打开目标与限制">要求</button>
          <button type="button" className="btn btn-sm graph-drawer-toggle" data-drawer="inspector" aria-label="打开反馈">反馈</button>
        </span>
      </div>
      <div className="attempt-body">
        <ArtifactBody kind={data.kind} content={data.content} readOnly />
      </div>
      <div className="attempt-foot">
        <button type="button" className="btn" onClick={() => setView({ kind: 'practice', exerciseId, ...(latest ? { attemptId: latest.id } : {}) })}>回到第 {latest?.round ?? data.round} 轮</button>
        {blocker && exercise.data.status !== 'closed' ? <span className="meta">{blocker}</span> : null}
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => setView({ kind: 'practice', exerciseId, compare: { left: data.id, right: againstCurrent } })} data-testid="version-compare">与{againstCurrent ? '当前草稿' : '最新版本'}比较</button>
        {exercise.data.status !== 'closed' ? (
          <button type="button" className="btn btn-primary" disabled={actions.busy !== null || blocker !== null} title={blocker ?? undefined} onClick={() => void actions.rewrite(data.id)} data-testid="version-rewrite">
            {actions.busy === 'rewrite' ? '正在准备…' : '基于此版本重写'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
