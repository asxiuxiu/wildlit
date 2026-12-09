import { useRunGraph } from '../graph/data';
import { useGraphUi } from '../graph/state';
import { back, stepEvidence } from './jump';

/** 阅读器右侧「原文证据」：逐条切换证据，阅读器同步高亮（GRAPH-021）；返回不触发 AI（GRAPH-025）。 */
export function EvidencePanel() {
  const focus = useGraphUi((state) => state.evidenceFocus);
  const setFocus = useGraphUi((state) => state.setEvidenceFocus);
  const graph = useRunGraph(focus?.runId);
  if (!focus) return null;
  const node = graph.data?.nodes.find((item) => item.id === focus.nodeId);
  const evidence = graph.data?.evidence[focus.nodeId] ?? [];
  const current = evidence[focus.index];
  const located = evidence.filter((item) => item.located);
  const position = current ? located.indexOf(current) : -1;

  const step = (delta: number): void => { stepEvidence(delta); };

  return (
    <div className="inspector-content evidence-panel" data-testid="evidence-panel">
      <div className="panel-head">
        <span>原文证据</span>
        <button type="button" className="icon-button" onClick={() => setFocus(null)} aria-label="关闭证据面板，回到阅读排版" title="回到阅读排版">×</button>
      </div>
      <div className="inspector-scroll">
        {!node || !current ? <div className="list-skeleton"><div className="skeleton" style={{ width: '60%' }} /><div className="skeleton" style={{ width: '85%' }} /></div> : (
          <div className="inspector-fade" key={current.id}>
            <span className="badge" data-testid="evidence-position">证据 {position + 1} / {located.length} · 已定位</span>
            <div className="inspector-type">{node.typeLabel}</div>
            <h2 className="inspector-title">{node.title}</h2>
            <p className="inspector-summary">{node.summary}</p>
            {current.anchor ? <p className="evidence-where mono">第 {current.anchor.chapterOrdinal} 章 · §{current.anchor.paragraph}</p> : null}
            <blockquote className="evidence-current">「{current.quote}」</blockquote>
            <div className="evidence-pager">
              <button type="button" className="btn btn-sm" onClick={() => step(-1)} disabled={located.length < 2} title="[">上一条证据</button>
              <button type="button" className="btn btn-sm" onClick={() => step(1)} disabled={located.length < 2} title="]">下一条证据</button>
            </div>
            <button type="button" className="btn btn-primary evidence-back" onClick={() => back()} data-testid="evidence-back">返回原分析位置<kbd>Backspace</kbd></button>
            {evidence.length > located.length ? <p className="meta">另有 {evidence.length - located.length} 条证据待定位，不跳转。</p> : null}
            <p className="quiet-note">在这里重读不会自动发起分析。</p>
          </div>
        )}
      </div>
    </div>
  );
}
