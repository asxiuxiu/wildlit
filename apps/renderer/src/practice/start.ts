import { useUi, type PracticeSource } from '../store';

/** 打开新建练习页；取消时回到发起的地方（分析现场由图谱状态保留） */
export function openCreateExercise(source: PracticeSource): void {
  const { view, setView } = useUi.getState();
  setView({ kind: 'practice-new', source, back: view.kind === 'practice-new' ? view.back ?? { kind: 'practice' } : view });
}
