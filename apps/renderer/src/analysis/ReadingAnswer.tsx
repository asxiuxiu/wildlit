import { useLayoutEffect, useRef, useState } from 'react';
import type { GraphNode, RunGraphResponse } from '@inkframe/shared';
import type { api } from '../lib/api';
import { OriginTag, ReviewTag, ValidityTag } from '../graph/StateBadges';
import { isActiveStatus } from '../graph/data';
import { MISMATCH_LABEL, stopReasonText } from '../graph/labels';
import { viewScroll } from '../graph/scroll';
import { useGraphUi } from '../graph/state';
import { goto } from '../reader/jump';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { readStats } from './timeline';
import './ReadingAnswer.css';

type Run = Awaited<ReturnType<typeof api.getRun>>;

function AnswerProgress({ run, onRetry }: { run: Run; onRetry: () => void }) {
  if (isActiveStatus(run.status)) {
    const { paragraphs, lastChapter } = readStats(run.toolCalls);
    const status = run.paused ? '已暂停，可在下方继续。'
      : run.status === 'awaiting_scope' ? '等待确认阅读范围。'
      : paragraphs ? `已读 ${paragraphs.toLocaleString('zh-CN')} 段，正在核对原文…`
      : `正在读第 ${lastChapter ?? run.scope.selection?.chapter ?? run.scope.chapterFrom} 章…`;
    return <p className="answer-progress" role="status">{status}</p>;
  }
  const noEvidence = run.toolCalls.some(({ tool, result }) => tool === 'create_node'
    && result && typeof result === 'object' && 'reason' in result && result.reason === 'unresolved_evidence');
  const reason = run.status === 'cancelled' ? '已取消这次提问。'
    : run.stopReason?.startsWith('budget:') ? `${stopReasonText(run.stopReason)}，还没收到回答。`
    : run.status === 'failed' && run.error ? `回答失败，${run.error}`
    : noEvidence ? '回答没能通过原文核对。可以补充上下文后再问。' : '这次没有收到回答。';
  return <section className="answer-retry">
    <p role="status">{reason}</p>
    <button type="button" className="btn btn-sm" onClick={onRetry}>重新提问</button>
  </section>;
}

function AnswerSection({ node, graph }: { node: GraphNode; graph: RunGraphResponse }) {
  const evidence = graph.evidence[node.id] ?? [];
  const inspect = (tab: 'detail' | 'discuss') => {
    const ui = useGraphUi.getState();
    ui.select(node.id);
    ui.setInspectorTab(tab);
    useUi.getState().revealInspector();
    if (tab === 'discuss') ui.focusComposer();
  };
  return <section className="answer-section" data-testid="reading-answer" data-focus-id={node.id}>
    <div className="answer-byline">
      <OriginTag origin={node.origin} />
      {node.incomplete ? <span className="meta">未完成</span> : <ReviewTag review={node.review} />}
      <ValidityTag validity={node.validity} />
    </div>
    <h2>{node.title}</h2>
    {node.summary && <p className="answer-text">{node.summary}</p>}
    {evidence.length > 0 && <div className="answer-evidence" aria-label="原文依据">
      <h3>原文依据</h3>
      {evidence.map((item, index) => <blockquote key={item.id}>
        <p>{item.quote}</p>
        <div className="answer-source">
          {item.origin === 'user' && <span>我添加的</span>}
          {item.role !== 'supports' && <span>{item.role === 'contradicts' ? '反证' : '例证'}</span>}
          {item.located && item.anchor
            ? <button type="button" className="btn-text" data-focus-id={'answer-' + item.id} data-testid="answer-source"
                onClick={() => {
                  const ui = useGraphUi.getState();
                  if (ui.selection === node.id) ui.setEvidenceIndex(index);
                  goto({ bookId: graph.bookId, runId: graph.runId, nodeId: node.id, evidence, index, focus: 'evidence-row', focusId: 'answer-' + item.id });
                }}>
                第 {item.anchor.chapterOrdinal} 章 · 第 {item.anchor.paragraph} 段　查看原文<Icon name="right" />
              </button>
            : <span>待定位 · {item.mismatchReason ? MISMATCH_LABEL[item.mismatchReason] : '仅显示保存的引文。'}</span>}
        </div>
      </blockquote>)}
    </div>}
    {node.primaryConclusion && <section className="answer-conclusion"><h3>我的结论</h3><p>{node.primaryConclusion.bodyMd}</p></section>}
    <div className="answer-actions">
      <button type="button" className="btn btn-sm" onClick={() => inspect('discuss')}><Icon name="chat" />继续追问{node.messageCount > 0 ? ` · ${node.messageCount}` : ''}</button>
      <button type="button" className="btn-text" onClick={() => inspect('detail')}>查看详情与修订</button>
    </div>
  </section>;
}

/** 历史提问可能有多条发现。按原顺序阅读，证据、讨论和审阅仍各自归属原来的记录。 */
export function ReadingAnswer({ run, graph, initialScrollTop, onRetry }: {
  run: Run; graph: RunGraphResponse; initialScrollTop?: number; onRetry: () => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const expandKey = 'inkframe:expanded-passage:' + run.id;
  const [expanded, setExpanded] = useState(() => sessionStorage.getItem(expandKey) === '1');
  const selection = run.scope.selection;
  const longQuote = selection && (selection.quote.length > 160 || selection.quote.split('\n').length > 3);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = initialScrollTop ?? 0;
  }, [initialScrollTop]);
  return <div className="answer-scroll" ref={scroll} onScroll={event => { viewScroll.current = event.currentTarget.scrollTop; }} data-testid="reading-question">
    <article className="answer-page">
      <header className="answer-question">
        <h1>{run.question}</h1>
        {selection && <div className="answer-passage">
          <span className="meta">所选原文 · 第 {selection.chapter} 章{selection.paragraph && ` · 第 ${selection.paragraph} 段起`}</span>
          <blockquote data-folded={!!longQuote && !expanded}>{selection.quote}</blockquote>
          {longQuote && <button type="button" className="btn-text" aria-expanded={expanded} onClick={() => {
            sessionStorage.setItem(expandKey, expanded ? '0' : '1');
            setExpanded(!expanded);
          }}>{expanded ? '收起选段' : '展开选段'}</button>}
        </div>}
      </header>
      {graph.nodes.length === 0 ? <AnswerProgress run={run} onRetry={onRetry} />
        : graph.nodes.map(node => <AnswerSection key={node.id} node={node} graph={graph} />)}
      {graph.nodes.length > 0 && !isActiveStatus(run.status) && <footer>
        <button type="button" className="btn-text" onClick={onRetry}><Icon name="newChat" />修改问题再问</button>
      </footer>}
    </article>
  </div>;
}
