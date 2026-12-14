import { modifier } from '../lib/shortcut';
import { useEffect } from 'react';
import { ARTIFACT_KIND_LABELS, type Exercise } from '@inkframe/shared';
import { relativeTime } from '../lib/format';
import { useUi } from '../store';
import { Mochi } from '../workbench/Mochi';
import { useExercises } from './data';

function progress(exercise: Exercise): { label: string; state: string } {
  const last = exercise.attempts.at(-1);
  if (exercise.status === 'closed') return { label: `已结束 · 共 ${exercise.attempts.length} 轮`, state: 'closed' };
  if (!last) return { label: '还没开始作答', state: 'idle' };
  if (last.status === 'editing') return { label: `第 ${last.round} 轮作答中`, state: 'editing' };
  if (last.status === 'frozen') return { label: `第 ${last.round} 轮已定稿`, state: 'done' };
  if (last.feedbackStatus === 'pending') return { label: `第 ${last.round} 轮 · 反馈生成中`, state: 'pending' };
  if (last.feedbackStatus === 'failed') return { label: `第 ${last.round} 轮 · 反馈未完成`, state: 'failed' };
  return { label: `第 ${last.round} 轮 · 已有反馈`, state: 'done' };
}

/** 练习导航的落点：进行中的练习在前，其余按创建时间（交互契约 §一） */
export function PracticeList() {
  const setView = useUi((state) => state.setView);
  const exercises = useExercises();
  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);
  const list = [...(exercises.data ?? [])].sort((a, b) => Number(b.attempts.at(-1)?.status === 'editing') - Number(a.attempts.at(-1)?.status === 'editing'));

  return (
    <div className="page practice-list-page" data-testid="practice-list">
      <div className="page-heading"><div><h1>练习</h1><p>从拆书结果出发，独立作答，拿到落到具体位置的反馈。</p></div></div>
      {exercises.isLoading ? <section className="panel"><div className="list-skeleton">{[80, 60, 70].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%`, height: 32 }} />)}</div></section> : null}
      {exercises.isError ? <section className="panel empty" role="alert"><p>没能读取练习列表。</p><button type="button" className="btn" onClick={() => void exercises.refetch()}>重试</button></section> : null}
      {exercises.data && list.length === 0 ? (
        <section className="panel intro-content">
          <Mochi />
          <div>
            <h2>还没有练习</h2>
            <p>在拆书结果里选一张卡片，在右侧详情的「练习」里点「针对此内容练习」；也可以从你写的结论出发，或在场景流程里 {modifier}+点击多选卡片组成练习。</p>
            <button type="button" className="btn btn-primary" onClick={() => setView({ kind: 'library' })}>去书库</button>
          </div>
        </section>
      ) : null}
      {list.length > 0 ? (
        <section className="panel practice-list" aria-label="练习列表">
          {list.map((exercise) => {
            const state = progress(exercise);
            return (
              <button key={exercise.id} type="button" className="practice-row" onClick={() => setView({ kind: 'practice', exerciseId: exercise.id })} data-testid={`practice-row-${exercise.id}`}>
                <span className="practice-row-main">
                  <span className="practice-row-title">{exercise.title}</span>
                  <span className="meta">{exercise.source.label} · {ARTIFACT_KIND_LABELS[exercise.spec.artifactKind]}</span>
                </span>
                <span className="practice-row-state" data-state={state.state}>{state.label}</span>
                <span className="meta practice-row-time">{relativeTime(exercise.attempts.at(-1)?.createdAt ?? exercise.createdAt)}</span>
                <span className="practice-row-action">{state.state === 'editing' ? '继续作答' : '查看'}</span>
              </button>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
