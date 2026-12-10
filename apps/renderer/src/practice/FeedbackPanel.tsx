import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ArtifactKind, Feedback, FeedbackTarget, HardCheck } from '@inkframe/shared';
import { Mochi } from '../workbench/Mochi';
import { targetLabel } from './FocusTarget';
import { usePracticeFocus } from './data';
import { Term } from '../components/Glossary';

interface FeedbackPanelProps {
  kind: ArtifactKind;
  round: number;
  submitted: boolean;
  feedback: Feedback | null | undefined;
  loading: boolean;
  retrying: boolean;
  onRetry: () => void;
  /** 这份反馈针对哪个版本、和当前内容的关系 */
  notice?: string | null;
  /** 没有反馈时的说明；省略时是「提交后，反馈会出现在这里」 */
  emptyText?: string | undefined;
  /** 下一步：由用户决定重写、空白再练或结束 */
  footer?: ReactNode;
  /** 场景清单的场景顺序：定位标签写「场景 2 · 转折」 */
  sceneIds?: string[] | undefined;
}

const SceneOrder = createContext<string[] | undefined>(undefined);

function Locate({ kind, target }: { kind: ArtifactKind; target: FeedbackTarget | null }) {
  const focus = usePracticeFocus((state) => state.focus);
  const sceneIds = useContext(SceneOrder);
  if (!target) return null;
  const label = targetLabel(kind, target, sceneIds);
  return (
    <button type="button" className="feedback-locate" onClick={() => focus(target)} title={`定位到 ${label}`} data-testid="feedback-locate">
      定位 <span className="feedback-locate-target">{label}</span>
    </button>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="mono">{Math.max(0, Math.round((now - Date.parse(since)) / 1000))} s</span>;
}

function HardSection({ kind, hard }: { kind: ArtifactKind; hard: HardCheck[] }) {
  const unmet = hard.filter((item) => !item.ok);
  const met = hard.filter((item) => item.ok);
  return (
    <section className="feedback-section" aria-label="硬性条件" data-testid="feedback-hard">
      <h3>硬性条件 <span className="feedback-count">{unmet.length > 0 ? `${unmet.length} 项未满足` : `${met.length} 项全部满足`}</span></h3>
      <ul className="feedback-list">
        {unmet.map((item) => (
          <li key={item.id} className="feedback-item" data-ok="false">
            <p><span className="feedback-glyph" aria-label="未满足">△</span>{item.rule}：实际 {item.actual}</p>
            <div className="feedback-item-foot"><span className="meta">要求 {item.required}</span><Locate kind={kind} target={item.target} /></div>
          </li>
        ))}
        {met.map((item) => (
          <li key={item.id} className="feedback-item" data-ok="true">
            <p><span className="feedback-glyph" aria-label="已满足">✓</span>{item.rule}<span className="meta"> · {item.actual}</span></p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 反馈三段（S5 §4.3）：硬性条件 / 结构观察 / 主观效果，再加「需要你自己判断」。
 * 段间 1px 分隔线，不用卡片；没有总分、星级、雷达图（S5-2）；每条都能定位（S5-3）。
 */
export function FeedbackPanel(props: FeedbackPanelProps) {
  return <SceneOrder.Provider value={props.sceneIds}><FeedbackBody {...props} /></SceneOrder.Provider>;
}

function FeedbackBody({ kind, round, submitted, feedback, loading, retrying, onRetry, notice, emptyText, footer }: FeedbackPanelProps) {
  const head = (
    <>
      <div className="panel-head"><span>反馈 · 第 {round} 轮</span>{submitted ? <span className="feedback-noscore"><Term k="feedback">不打总分</Term></span> : null}</div>
      {notice ? <p className="feedback-notice" data-testid="feedback-notice">{notice}</p> : null}
    </>
  );

  if (!submitted) {
    return (
      <div className="inspector-content feedback-panel" data-testid="feedback-panel">
        {head}
        <div className="inspector-scroll feedback-empty">
          <Mochi />
          <p>{emptyText ?? '提交后，反馈会出现在这里。'}</p>
          <p className="meta">硬性条件由程序检查；结构观察与主观效果由模型给出，每条都定位到你写的字段或段落。不打分，也不替你写。</p>
        </div>
        {footer}
      </div>
    );
  }

  if (loading || !feedback) {
    return <div className="inspector-content feedback-panel">{head}<div className="inspector-scroll"><div className="list-skeleton">{[60, 85, 40, 75].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div></div></div>;
  }

  const { report } = feedback;
  return (
    <div className="inspector-content feedback-panel" data-testid="feedback-panel" data-status={feedback.status}>
      {head}
      <div className="inspector-scroll feedback-scroll">
        <HardSection kind={kind} hard={report.hard} />

        {feedback.status === 'pending' ? (
          <section className="feedback-section feedback-pending" aria-live="polite" data-testid="feedback-pending">
            <h3>结构观察与主观效果</h3>
            <p className="meta">模型正在读你写的内容 · <Elapsed since={feedback.createdAt} /></p>
            <div className="feedback-skeleton">{[92, 70, 84, 55].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div>
          </section>
        ) : null}

        {feedback.status === 'failed' && feedback.error ? (
          <section className="feedback-section feedback-error" role="alert" data-testid="feedback-error">
            <h3>结构观察与主观效果没有生成</h3>
            <p>{feedback.error.message}</p>
            <p className="meta mono">{feedback.error.code}</p>
            <div><button type="button" className="btn btn-sm" onClick={onRetry} disabled={retrying} data-testid="feedback-retry">{retrying ? '正在重试…' : '重新生成'}</button></div>
          </section>
        ) : null}

        {feedback.status === 'ready' ? (
          <div className="feedback-ready">
            <section className="feedback-section" aria-label="结构观察" data-testid="feedback-structural">
              <h3>结构观察</h3>
              {report.structural.length === 0 ? <p className="meta">这一轮没有结构观察。</p> : (
                <ul className="feedback-list">
                  {report.structural.map((item) => (
                    <li key={item.id} className="feedback-item">
                      <p>{item.observation}</p>
                      {item.evidence ? <p className="feedback-evidence">{item.evidence}</p> : null}
                      <div className="feedback-item-foot"><span className="meta">把握 {item.confidence === 'high' ? '较高' : item.confidence === 'low' ? '较低' : '中等'}</span><Locate kind={kind} target={item.target} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="feedback-section" aria-label="主观效果" data-testid="feedback-subjective">
              <h3>主观效果 <span className="feedback-count">可自行判断</span></h3>
              {report.subjective.length === 0 ? <p className="meta">这一轮没有主观效果的观察。</p> : (
                <ul className="feedback-list">
                  {report.subjective.map((item) => (
                    <li key={item.id} className="feedback-item">
                      <p><span className="subjective-pill">主观</span>{item.observation}</p>
                      <p className="meta">{item.note}</p>
                      <div className="feedback-item-foot"><span /><Locate kind={kind} target={item.target} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {report.gaps.length > 0 ? (
              <section className="feedback-section" aria-label="需要你自己判断" data-testid="feedback-gaps">
                <h3>需要你自己判断</h3>
                <ul className="feedback-list">{report.gaps.map((gap) => <li key={gap} className="feedback-item"><p>{gap}</p></li>)}</ul>
              </section>
            ) : null}
            {feedback.dropped > 0 ? <p className="meta feedback-dropped" data-testid="feedback-dropped">另有 {feedback.dropped} 条因为像在代写、或没有指出位置，已丢弃。</p> : null}
          </div>
        ) : null}
      </div>
      {feedback.status !== 'pending' ? footer : null}
    </div>
  );
}
