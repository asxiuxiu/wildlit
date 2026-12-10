import { useState } from 'react';
import type { GraphEvidence } from '@inkframe/shared';
import { StateGlyph } from '../StateBadges';

const ROLE_LABEL: Record<GraphEvidence['role'], string> = { supports: '支持', contradicts: '反对', illustrates: '例证' };

interface EvidenceListProps {
  evidence: GraphEvidence[];
  current: number;
  full?: boolean;
  onPick: (index: number) => void;
  onJump: (index: number) => void;
  onMismatch: (index: number) => void;
  /** 给出时每行可移除，理由可选 */
  onRemove?: (index: number, reason: string) => void;
}

/** 证据行：段号 + 引文摘要（两行截断）+ 状态 + 跳转。待定位只给快照与说明，不给跳转。 */
export function EvidenceList({ evidence, current, full = false, onPick, onJump, onMismatch, onRemove }: EvidenceListProps) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  if (evidence.length === 0) return <p className="inspector-empty">这张卡片没有证据。</p>;
  return (
    <ol className="evidence-list" data-full={full}>
      {evidence.map((item, index) => (
        <li
          key={item.id}
          className="evidence-row"
          data-current={index === current}
          data-located={item.located}
          data-focus-id={item.id}
          data-testid={`evidence-row-${index}`}
        >
          <button type="button" className="evidence-main" onClick={() => onPick(index)} aria-current={index === current}>
            <span className="evidence-loc">
              {item.located && item.anchor ? (
                <><span className="mono">第 {item.anchor.chapterOrdinal} 章 §{item.anchor.paragraph}</span><span className="state-tag" data-axis="evidence" data-value="located">已定位</span></>
              ) : (
                <span className="state-tag" data-axis="evidence" data-value="pending"><StateGlyph kind="pending" />待定位 · 快照</span>
              )}
              {item.origin === 'user' ? <span className="evidence-tag" data-origin="user"><StateGlyph kind="dot" />我加</span> : null}
              {item.role !== 'supports' ? <span className="evidence-tag" data-role={item.role}>{ROLE_LABEL[item.role]}</span> : null}
            </span>
            <span className="evidence-quote">「{item.quote}」</span>
          </button>
          {item.located ? (
            <button type="button" className="btn btn-sm evidence-jump" onClick={() => onJump(index)} title="跳到原文并高亮（返回用 Backspace）" data-testid={`evidence-jump-${index}`}>跳原文</button>
          ) : (
            <button type="button" className="btn btn-sm btn-ghost evidence-jump" onClick={() => onMismatch(index)} data-testid={`evidence-mismatch-${index}`}>查看</button>
          )}
          {onRemove ? <button type="button" className="evidence-remove" aria-label={`移除证据 ${index + 1}`} title="移除这条证据" onClick={() => { setRemoving(item.id); setReason(''); }} data-testid={`evidence-remove-${index}`}>×</button> : null}
          {onRemove && removing === item.id ? (
            <form className="evidence-confirm" onSubmit={(event) => { event.preventDefault(); setRemoving(null); onRemove(index, reason.trim()); }} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setRemoving(null); } }}>
              <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="移除理由（可选）" maxLength={200} autoFocus aria-label="移除理由" />
              <button type="button" className="btn btn-sm" onClick={() => setRemoving(null)}>取消</button>
              <button type="submit" className="btn btn-sm btn-danger" data-testid={`evidence-remove-confirm-${index}`}>移除</button>
            </form>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
