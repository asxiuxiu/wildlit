import type { NodeOrigin, NodeReview, NodeValidity } from '@inkframe/shared';
import { ORIGIN_LABEL, REVIEW_LABEL, VALIDITY_LABEL } from './labels';

/**
 * 状态不只靠颜色（GRAPH-035）：每个状态都有独立形状 + 文字，颜色只是冗余编码。
 * AI = 空心方框，我 = 实心小圆；审阅五态各有形状；可能过期 = 断链。
 */
type Glyph = 'square' | 'dot' | 'draft' | 'discussing' | 'reread' | 'disputed' | 'confirmed' | 'stale' | 'pending';

export function StateGlyph({ kind }: { kind: Glyph }) {
  const common = { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true, className: 'state-glyph' } as const;
  switch (kind) {
    case 'square': return <svg {...common}><rect x="1.5" y="1.5" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;
    case 'dot': return <svg {...common}><circle cx="5" cy="5" r="3" fill="currentColor" /></svg>;
    case 'draft': return <svg {...common}><circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="1.6 1.4" /></svg>;
    case 'discussing': return <svg {...common}><circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M5 1.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" /></svg>;
    case 'reread': return <svg {...common}><circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.2" /><circle cx="5" cy="5" r="1" fill="currentColor" /></svg>;
    case 'disputed': return <svg {...common}><path d="M5 1.4 8.8 8.4H1.2z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>;
    case 'confirmed': return <svg {...common}><path d="M1.6 5.4 4 7.7 8.5 2.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'stale': return <svg {...common}><path d="M4.2 3.2 5.4 2a2 2 0 0 1 2.8 2.8L7 6M5.8 6.8 4.6 8A2 2 0 0 1 1.8 5.2L3 4" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" /><path d="M6.6 1.2v1M8.8 3.4h-1" stroke="currentColor" strokeWidth="1" strokeLinecap="round" /></svg>;
    case 'pending': return <svg {...common}><circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M5 3v2.3M5 6.8v.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>;
  }
}

const REVIEW_GLYPH: Record<NodeReview, Glyph> = {
  draft: 'draft',
  discussing: 'discussing',
  needs_reread: 'reread',
  disputed: 'disputed',
  confirmed: 'confirmed',
};

export function OriginTag({ origin }: { origin: NodeOrigin }) {
  return (
    <span className="state-tag" data-axis="origin" data-value={origin} title={origin === 'ai' ? '来源：AI 草稿' : '来源：我'}>
      <StateGlyph kind={origin === 'ai' ? 'square' : 'dot'} />
      {ORIGIN_LABEL[origin]}
    </span>
  );
}

export function ReviewTag({ review }: { review: NodeReview }) {
  return (
    <span className="state-tag" data-axis="review" data-value={review} title={`审阅：${REVIEW_LABEL[review]}`}>
      <StateGlyph kind={REVIEW_GLYPH[review]} />
      {REVIEW_LABEL[review]}
    </span>
  );
}

export function ValidityTag({ validity, showFresh = false }: { validity: NodeValidity; showFresh?: boolean }) {
  if (validity === 'fresh' && !showFresh) return null;
  return (
    <span className="state-tag" data-axis="validity" data-value={validity} title={validity === 'fresh' ? '仍然有效（系统根据下层卡片自动判断）' : '它依赖的下层卡片改过了，这个判断可能需要重看（系统自动判断）'}>
      {validity === 'fresh' ? <StateGlyph kind="confirmed" /> : <StateGlyph kind="stale" />}
      {VALIDITY_LABEL[validity]}
    </span>
  );
}

export function EvidenceCount({ total, located }: { total: number; located: number }) {
  const pending = total - located;
  if (total === 0) return <span className="state-tag" data-axis="evidence" data-value="none">无证据</span>;
  return (
    <span className="state-tag" data-axis="evidence" data-value={pending > 0 ? 'pending' : 'located'} title={`证据 ${total} 条，${located} 条已定位${pending > 0 ? `，${pending} 条待定位` : ''}`}>
      {pending > 0 ? <StateGlyph kind="pending" /> : null}
      {pending > 0 ? `${pending} 待定位` : `证据 ${total}`}
    </span>
  );
}
