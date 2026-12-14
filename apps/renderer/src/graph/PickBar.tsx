import { modifier } from '../lib/shortcut';
import { useEffect } from 'react';
import { openCreateExercise } from '../practice/start';
import { useGraphUi } from './state';

/** 图谱多选浮条：Ctrl/Cmd+点击增减节点，「以所选节点组成练习」 */
export function PickBar({ runId }: { runId: string | undefined }) {
  const picks = useGraphUi((state) => state.picks);
  const clear = useGraphUi((state) => state.clearPicks);

  useEffect(() => { clear(); }, [runId, clear]);
  useEffect(() => {
    if (picks.length === 0) return;
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (event.key === 'Escape' && !(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) && !document.querySelector('.overlay')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picks.length, clear]);

  if (picks.length === 0) return null;
  return (
    <div className="pick-bar" role="toolbar" aria-label="多选卡片" data-testid="pick-bar">
      <span className="pick-bar-count">已选 <span className="mono">{picks.length}</span> 张卡片</span>
      <span className="meta">{picks.length < 2 ? `${modifier}+点击再选一个` : `${modifier}+点击增减 · Esc 清除`}</span>
      <button type="button" className="btn btn-primary btn-sm" disabled={picks.length < 2} onClick={() => openCreateExercise({ sourceKind: 'node', sourceId: picks[0]!, nodeIds: picks })} data-testid="pick-practice">以所选卡片组成练习</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>清除</button>
    </div>
  );
}
