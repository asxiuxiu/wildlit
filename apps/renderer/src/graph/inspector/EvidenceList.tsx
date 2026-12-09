import type { GraphEvidence } from '@inkframe/shared';
import { StateGlyph } from '../StateBadges';

interface EvidenceListProps {
  evidence: GraphEvidence[];
  current: number;
  full?: boolean;
  onPick: (index: number) => void;
  onJump: (index: number) => void;
  onMismatch: (index: number) => void;
}

/** 证据行：段号 + 引文摘要（两行截断）+ 状态 + 跳转。待定位只给快照与说明，不给跳转。 */
export function EvidenceList({ evidence, current, full = false, onPick, onJump, onMismatch }: EvidenceListProps) {
  if (evidence.length === 0) return <p className="inspector-empty">这个节点没有证据。</p>;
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
            </span>
            <span className="evidence-quote">「{item.quote}」</span>
          </button>
          {item.located ? (
            <button type="button" className="btn btn-sm evidence-jump" onClick={() => onJump(index)} title="跳到原文并高亮（返回用 Backspace）" data-testid={`evidence-jump-${index}`}>跳原文</button>
          ) : (
            <button type="button" className="btn btn-sm btn-ghost evidence-jump" onClick={() => onMismatch(index)} data-testid={`evidence-mismatch-${index}`}>查看</button>
          )}
        </li>
      ))}
    </ol>
  );
}
