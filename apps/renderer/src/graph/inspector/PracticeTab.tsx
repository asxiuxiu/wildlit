import { ARTIFACT_KIND_LABELS, type GraphNode } from '@inkframe/shared';
import { useExercises } from '../../practice/data';
import { openCreateExercise } from '../../practice/start';
import { useUi } from '../../store';

/** 检查器「练习」：从这个节点出发的练习，与新建入口（S5 §2.1） */
export function PracticeTab({ node }: { node: GraphNode }) {
  const exercises = useExercises({ sourceKind: 'node', sourceId: node.id });
  const setView = useUi((state) => state.setView);
  const list = exercises.data ?? [];
  return (
    <section className="inspector-section practice-tab" data-testid="practice-tab">
      <p className="meta">从「{node.title}」出发，在新材料里练同一种写法。先确认目标和限制，作答区从空白开始。</p>
      <div><button type="button" className="btn btn-primary btn-sm" onClick={() => openCreateExercise({ sourceKind: 'node', sourceId: node.id })} data-testid="practice-from-node">针对此内容练习</button></div>
      {exercises.isLoading ? <div className="skeleton" style={{ width: '60%' }} /> : null}
      {list.length > 0 ? (
        <>
          <h3>已有练习 <span className="meta">{list.length}</span></h3>
          <ul className="practice-tab-list">
            {list.map((exercise) => {
              const last = exercise.attempts.at(-1);
              return (
                <li key={exercise.id}>
                  <button type="button" className="practice-tab-row" onClick={() => setView({ kind: 'practice', exerciseId: exercise.id })}>
                    <span>{exercise.title}</span>
                    <span className="meta">{ARTIFACT_KIND_LABELS[exercise.spec.artifactKind]} · {last ? `第 ${last.round} 轮${last.status === 'editing' ? '作答中' : ''}` : '未开始'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}
