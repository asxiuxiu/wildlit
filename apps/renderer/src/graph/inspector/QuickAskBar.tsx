import { useEffect, useRef, useState } from 'react';
import { MORE_QUICK, PRIMARY_QUICK, QUICK_PROMPTS, type QuickAsk } from '@inkframe/shared';
import { openCreateExercise } from '../../practice/start';
import { useGraphUi } from '../state';

/** 快捷提问只预填输入框并聚焦，不直接发送（S4 §2.1） */
export function useQuickAsk(nodeId: string) {
  return (key: QuickAsk): void => {
    const state = useGraphUi.getState();
    const current = state.drafts[nodeId]?.text ?? '';
    const prefill = QUICK_PROMPTS[key].prefill;
    state.setDraft(nodeId, current.trim() ? `${current.trimEnd()}\n${prefill}` : prefill, key);
    state.setInspectorTab('discuss');
    state.focusComposer();
  };
}

export function QuickChips({ nodeId, compact = false }: { nodeId: string; compact?: boolean }) {
  const ask = useQuickAsk(nodeId);
  const [more, setMore] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const onDown = (event: MouseEvent): void => { if (!root.current?.contains(event.target as Node)) setMore(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [more]);
  return (
    <div className="quick-chips" data-compact={compact} ref={root} role="group" aria-label="快捷提问">
      <span className="quick-scroll">
        {PRIMARY_QUICK.map((key) => <button key={key} type="button" className="quick-chip" onClick={() => ask(key)} data-testid={`quick-${key}`}>{QUICK_PROMPTS[key].label}</button>)}
      </span>
      <span className="quick-more">
        <button type="button" className="quick-chip quick-chip-more" aria-haspopup="menu" aria-expanded={more} aria-label="更多快捷提问" title="更多：补充上下文、找反例" onClick={() => setMore((value) => !value)}>⋯</button>
        {more ? (
          <span className="menu quick-menu" role="menu" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setMore(false); } }}>
            {MORE_QUICK.map((key) => <button key={key} type="button" role="menuitem" className="menu-item" autoFocus={key === MORE_QUICK[0]} onClick={() => { setMore(false); ask(key); }}>{QUICK_PROMPTS[key].label}</button>)}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** 检查器详情底部固定的一行入口 */
export function QuickAskBar({ nodeId }: { nodeId: string }) {
  const start = (): void => {
    const state = useGraphUi.getState();
    state.setInspectorTab('discuss');
    state.focusComposer();
  };
  return (
    <div className="quick-ask-bar" data-testid="quick-ask-bar">
      <QuickChips nodeId={nodeId} />
      <button type="button" className="quick-start" onClick={start} data-testid="start-discussion">
        <span>对这一点有疑问？说说你的看法</span>
        <span className="quick-start-action">开始讨论</span>
      </button>
      <button type="button" className="quick-practice" onClick={() => openCreateExercise({ sourceKind: 'node', sourceId: nodeId })} data-testid="practice-quick">针对此内容练习</button>
    </div>
  );
}
