import type { Paper, Typography } from '@inkframe/shared';
import { PAPER_LABELS } from '../lib/theme';

interface TypographySettingsProps {
  typography: Typography;
  onChange: (next: Typography) => void;
  onClose?: () => void;
}

const PAPERS: Paper[] = ['dark', 'sepia', 'light'];

export function TypographyPopover({ typography, onChange, onClose }: TypographySettingsProps) {
  return (
    <div className={onClose ? 'typography-popover' : 'typography-settings'} role={onClose ? 'dialog' : 'group'} aria-label="排版设置" onKeyDown={(event) => { if (event.key === 'Escape') onClose?.(); }}>
      <div className="setting-field">
        <label htmlFor="reader-font-size"><span>字号</span><span className="mono">{typography.fontSize} px</span></label>
        <input id="reader-font-size" type="range" min={15} max={22} step={1} value={typography.fontSize} onChange={(event) => onChange({ ...typography, fontSize: Number(event.target.value) })} />
      </div>
      <div className="setting-field">
        <label htmlFor="reader-line-height"><span>行高</span><span className="mono">{Math.round(typography.fontSize * typography.lineHeight)} px</span></label>
        <input id="reader-line-height" type="range" min={1.6} max={2} step={0.1} value={typography.lineHeight} onChange={(event) => onChange({ ...typography, lineHeight: Number(event.target.value) })} />
      </div>
      <div className="setting-field">
        <label htmlFor="reader-width"><span>栏宽</span><span className="mono">{typography.widthChars} 字</span></label>
        <input id="reader-width" type="range" min={32} max={46} step={2} value={typography.widthChars} onChange={(event) => onChange({ ...typography, widthChars: Number(event.target.value) })} />
      </div>
      <div className="setting-field">
        <span className="setting-label">纸张色</span>
        <div className="paper-options">
          {PAPERS.map((paper) => <button key={paper} type="button" data-active={typography.paper === paper} aria-pressed={typography.paper === paper} onClick={() => onChange({ ...typography, paper })}>{PAPER_LABELS[paper]}</button>)}
        </div>
      </div>
      {onClose ? <button type="button" className="btn" onClick={onClose}>完成</button> : null}
    </div>
  );
}
