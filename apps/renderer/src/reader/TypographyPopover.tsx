import type { Paper, Typography } from '@inkframe/shared';
import { PAPER_LABELS } from '../lib/theme';

interface TypographyPopoverProps {
  typography: Typography;
  onChange: (next: Typography) => void;
  onClose: () => void;
}

const PAPERS: Paper[] = ['dark', 'sepia', 'light'];

export function TypographyPopover({ typography, onChange, onClose }: TypographyPopoverProps) {
  return (
    <div
      className="typography-popover"
      role="dialog"
      aria-label="排版设置"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <label>
        <span>字号</span>
        <span className="mono">{typography.fontSize}</span>
      </label>
      <input
        type="range"
        min={15}
        max={22}
        step={1}
        value={typography.fontSize}
        onChange={(event) => onChange({ ...typography, fontSize: Number(event.target.value) })}
      />

      <label>
        <span>行高</span>
        <span className="mono">{typography.lineHeight.toFixed(1)}</span>
      </label>
      <input
        type="range"
        min={1.6}
        max={2}
        step={0.1}
        value={typography.lineHeight}
        onChange={(event) => onChange({ ...typography, lineHeight: Number(event.target.value) })}
      />

      <label>
        <span>宽度</span>
        <span className="mono">{typography.widthChars} 字</span>
      </label>
      <input
        type="range"
        min={32}
        max={46}
        step={2}
        value={typography.widthChars}
        onChange={(event) => onChange({ ...typography, widthChars: Number(event.target.value) })}
      />

      <div>
        <div className="meta" style={{ marginBottom: 6 }}>
          纸张色
        </div>
        <div className="paper-options">
          {PAPERS.map((paper) => (
            <button
              key={paper}
              type="button"
              data-active={typography.paper === paper}
              onClick={() => onChange({ ...typography, paper })}
            >
              {PAPER_LABELS[paper]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
