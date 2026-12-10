import { useEffect, useState, type RefObject } from 'react';
import { OPENING_FIELDS, SCENE_FIELDS, type ArtifactKind, type FeedbackTarget } from '@inkframe/shared';
import { targetKey, usePracticeFocus } from './data';

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * 反馈定位的落点：target 指到自己时滚入视野、聚焦（不再滚动）并高亮 1.6 秒。
 * 返回是否处于高亮中，组件据此设 data-located。
 */
export function useFocusTarget(target: FeedbackTarget, ref: RefObject<HTMLElement | null>, focusable?: RefObject<HTMLElement | null>): boolean {
  const key = targetKey(target);
  const seq = usePracticeFocus((state) => (state.target && targetKey(state.target) === key ? state.seq : 0));
  const [located, setLocated] = useState(false);
  useEffect(() => {
    if (!seq || !ref.current) return;
    ref.current.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    const element = focusable?.current ?? ref.current;
    element.focus({ preventScroll: true });
    setLocated(true);
    const timer = window.setTimeout(() => setLocated(false), 1600);
    return () => window.clearTimeout(timer);
  }, [seq, ref, focusable]);
  return located;
}

/** 定位按钮上的文字：开篇结构 / 章末钩子，场景清单 / 场景 2 · 转折，或 §3 */
export function targetLabel(kind: ArtifactKind, target: FeedbackTarget, sceneIds?: string[]): string {
  if (target.kind === 'paragraph') return `§${target.index + 1}`;
  if (kind === 'scene_list') {
    const [id, key] = target.path.split('.');
    const index = sceneIds?.indexOf(id ?? '') ?? -1;
    const field = SCENE_FIELDS.find((item) => item.key === key)?.label ?? '';
    return `${index >= 0 ? `场景 ${index + 1}` : '场景'}${field ? ` · ${field}` : ''}`;
  }
  const field = OPENING_FIELDS.find((item) => item.key === target.path);
  return kind === 'opening' && field ? field.label : target.path;
}
