import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LanguageExampleAttrsSchema, type SemanticGraph } from '@inkframe/shared';
import { goto } from '../../reader/jump';
import { viewScroll } from '../scroll';
import { useGraphUi } from '../state';

interface LanguageExamplesProps {
  bookId: string;
  runId: string;
  graph: SemanticGraph;
  initialScrollTop?: number;
  onOpen: (id: string) => void;
  onStart: () => void;
}

export function LanguageExamples({ bookId, runId, graph, initialScrollTop, onOpen, onStart }: LanguageExamplesProps) {
  const key = `inkframe:language-filter:${runId}`;
  const [query, setQuery] = useState(() => sessionStorage.getItem(key) ?? '');
  const [category, setCategory] = useState(() => sessionStorage.getItem(`${key}:category`) ?? '');
  const scroll = useRef<HTMLDivElement>(null);
  const chapter = useGraphUi(state => state.filters.chapter);
  const rows = useMemo(() => graph.nodes.flatMap((node) => {
    if (node.type !== 'language_example') return [];
    const result = LanguageExampleAttrsSchema.safeParse(node.attrs);
    if (!result.success) return [];
    const evidence = graph.evidence[node.id] ?? [];
    const index = evidence.findIndex((item) => item.located && item.anchor && item.quote.includes(result.data.term));
    return [{ node, attrs: result.data, evidence, index }];
  }), [graph]);
  const titles = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node.title])), [graph.nodes]);
  const examplesByNode = useMemo(() => {
    const byNode = new Map<string, string[]>();
    for (const edge of graph.edges) {
      byNode.set(edge.from, [...(byNode.get(edge.from) ?? []), edge.to]);
      byNode.set(edge.to, [...(byNode.get(edge.to) ?? []), edge.from]);
    }
    return byNode;
  }, [graph.edges]);
  const categories = [...new Set(rows.map((row) => row.attrs.category))];
  const word = query.trim().toLocaleLowerCase();
  const visible = rows.filter(({ node, attrs, evidence }) => (chapter === null || node.chapterOrdinal === chapter)
    && (!category || attrs.category === category)
    && (!word || [attrs.term, attrs.context, attrs.usage, ...evidence.map((item) => item.quote)].some((value) => value.toLocaleLowerCase().includes(word))));

  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = initialScrollTop ?? 0; }, [initialScrollTop]);

  return (
    <section className="language-examples" aria-label="语料" data-testid="language-examples">
      <div className="language-tools">
        <input type="search" className="input" value={query} aria-label="搜索语料" placeholder="搜词语、场合或原文" onChange={(event) => { setQuery(event.target.value); sessionStorage.setItem(key, event.target.value); }} />
        <select className="select" value={category} aria-label="语料类别" onChange={(event) => { setCategory(event.target.value); sessionStorage.setItem(`${key}:category`, event.target.value); }}>
          <option value="">全部类别</option>
          {categories.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <span className="meta" aria-live="polite">{visible.length} 条语料</span>
        {chapter !== null && <button type="button" className="btn-text" onClick={() => {
          const ui = useGraphUi.getState();
          ui.setFilters({ ...ui.filters, chapter: null });
        }}>第 {chapter} 章 · 显示全部章节</button>}
      </div>
      <div className="language-scroll" ref={scroll} onScroll={(event) => { viewScroll.current = event.currentTarget.scrollTop; }}>
        {rows.length === 0 ? (
          <div className="graph-state"><h2>本次分析还没有语料</h2><p>用「时代感与语料」拆一章，提取能核对原文的词语和用例。</p><button type="button" className="btn" onClick={onStart}>新建分析</button></div>
        ) : visible.length === 0 ? <p className="graph-note">没有找到符合条件的语料。</p> : visible.map(({ node, attrs, evidence, index }) => {
          const source = evidence[index];
          return (
            <article key={node.id} className="language-row" data-focus-id={node.id}>
              <div className="language-term"><button type="button" className="btn-text" onClick={() => onOpen(node.id)}>{attrs.term}</button><span className="meta">{attrs.category}</span></div>
              <div className="language-content">
                <p>{attrs.context}</p>
                <p className="meta">{attrs.usage}</p>
                {source ? <blockquote>{source.quote}</blockquote> : null}
                {examplesByNode.get(node.id)?.map((id) => <button type="button" key={id} className="btn-text language-link" onClick={() => onOpen(id)}>{titles.get(id)}</button>)}
              </div>
              {source ? <button type="button" className="btn btn-sm language-evidence" onClick={() => {
                useGraphUi.getState().select(node.id);
                goto({ bookId, runId, nodeId: node.id, evidence, index, focus: 'graph-node' });
              }}>回第 {source.anchor?.chapterOrdinal} 章原文</button> : <span className="meta">待定位</span>}
            </article>
          );
        })}
      </div>
    </section>
  );
}
