import { useState } from 'react';
import { PlanCardDraftSchema, type PlanCard } from '@inkframe/shared';

function same(a: PlanCard, b: PlanCard) {
  return a.title === b.title && a.notes === b.notes && a.chapter === b.chapter && a.type === b.type && JSON.stringify(a.materials ?? []) === JSON.stringify(b.materials ?? []);
}

export function restoreCard(key: string, card: PlanCard) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return card;
    const { base, draft } = JSON.parse(raw);
    // 同一构思的其他卡片保存后版本号也会变化，只比较当前卡片。
    if (!base || !same(base, card)) return card;
    return { ...card, ...PlanCardDraftSchema.parse(draft) };
  } catch { return card; }
}

export function useCardDraft(workspace: string, planId: string, card: PlanCard, readonly: boolean) {
  const key = `inkframe:plan-draft:${workspace}:${planId}:${card.id}`;
  const [draft, update] = useState(() => readonly ? card : restoreCard(key, card));
  const [failed, setFailed] = useState(false);

  function clear() {
    try { localStorage.removeItem(key); } catch { setFailed(true); }
  }

  function setDraft(next: PlanCard) {
    update(next);
    setFailed(false);
    if (same(next, card)) return clear();
    try {
      localStorage.setItem(key, JSON.stringify({ base: card, draft: next }));
    } catch { setFailed(true); }
  }

  return { draft, setDraft, clear, failed, dirty: !same(draft, card) };
}
