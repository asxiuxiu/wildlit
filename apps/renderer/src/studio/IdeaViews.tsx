import { useMemo } from 'react';
import { IDEA_KINDS, IDEA_RELATIONS, IDEA_STATES, type Idea, type IdeaTie, type SemanticGraph, type Topic } from '@inkframe/shared';
import { GraphCanvas } from '../graph/canvas/GraphCanvas';
import { originName } from './topics';

export const boardViews = { graph:'联想图', list:'列表', compare:'分支对照', time:'时间线', causes:'因果图', people:'人物关系', clues:'伏笔与回收', rule:'世界规则', feeling:'感受', wall:'卡片墙' };
export type BoardView = keyof typeof boardViews;

export function projection(topic: Topic, ideas: Idea[], ties: IdeaTie[]): SemanticGraph {
  return {
    nodes: ideas.map(i => ({
      id:i.id, runId:topic.id, type:'idea', typeLabel:IDEA_KINDS[i.kind] + ' · ' + IDEA_STATES[i.state],
      title:i.body.slice(0,100), summary:[originName[i.origin],i.branch,i.time,i.check ? '需要复核' : ''].filter(Boolean).join(' · '),
      typeQuestion:null, attrs:{ branch:i.branch }, origin:i.origin === 'ai' ? 'ai' : 'user', review:i.state === 'decided' ? 'confirmed' : 'draft',
      validity:i.check ? 'potentially_stale' : 'fresh', incomplete:false, chapterOrdinal:null, firstBlockId:null,
      createdAt:topic.updatedAt,updatedAt:topic.updatedAt,createdBy:null,staleChildren:[],reviewedByUser:i.touched,
      conclusionCount:0,primaryConclusion:null,messageCount:0,
    })),
    edges:ties.map(t => ({ id:t.id, runId:topic.id,from:t.from,to:t.to,type:t.type,typeLabel:IDEA_RELATIONS[t.type] + (t.accepted ? '' : '？'),
      note:t.note,origin:t.touched ? 'user' : 'ai',review:t.accepted ? 'confirmed' : 'draft',createdAt:topic.updatedAt })),
    evidence:{},
  };
}

export function IdeaViews({ topic, items, mode, selected, select }: {
  topic:Topic; items:Idea[]; mode:BoardView; selected:string; select:(id:string) => void;
}) {
  const ids = new Set(items.map(i => i.id));
  const ties = topic.ties.filter(t => ids.has(t.from) && ids.has(t.to));
  const graph = useMemo(() => {
    const relevant = ties.filter(t => mode === 'causes' ? t.type === 'causes' && t.accepted : mode === 'people' ? t.type === 'wants' : true);
    const endpoints = new Set(relevant.flatMap(t => [t.from,t.to]));
    return projection(topic,mode === 'graph' ? items : items.filter(i => endpoints.has(i.id) || (mode === 'people' && i.kind === 'person')),relevant);
  },[topic,mode,items]);
  const card = (i:Idea) => <button className="studio-entry" key={i.id} aria-current={i.id === selected} onClick={() => select(i.id)}>
    <small>{[IDEA_KINDS[i.kind],originName[i.origin],IDEA_STATES[i.state],i.branch,i.time,i.check && '需要复核'].filter(Boolean).join(' · ')}</small>
    <span>{i.body}</span>
    {ties.filter(t => t.from === i.id).map(t => <small key={t.id}>→ {IDEA_RELATIONS[t.type]}{t.accepted ? '' : '？'} · {items.find(v => v.id === t.to)?.body.slice(0,32)}</small>)}
  </button>;
  if (mode === 'compare') return <>
    <h3>共同前提与问题</h3>{items.filter(i => !i.branch).map(card)}
    <div className="ink-compare">{topic.branches.map(b => <div key={b}><h3>{b}</h3>
      {items.filter(i => i.branch === b).map(card)}{!items.some(i => i.branch === b) && <p className="meta">还没有留下内容</p>}</div>)}</div>
    {!topic.branches.length && <p>出现不同的解释时，可以分别讨论。</p>}
  </>;
  if (mode === 'time') {
    const before = ties.filter(t => t.type === 'earlier' && t.accepted);
    const unknown = items.filter(i => !i.time && !before.some(t => t.from === i.id || t.to === i.id));
    const ordered = items.filter(i => !unknown.includes(i));
    const rows: Idea[][] = [];
    while (ordered.length) {
      const next = ordered.filter(i => !before.some(t => t.to === i.id && ordered.some(j => j.id === t.from)));
      if (!next.length) { unknown.push(...ordered); break; }
      rows.push(next);
      for (const i of next) ordered.splice(ordered.indexOf(i),1);
    }
    return <><p className="meta">按已确认的先后关系分层。同层不推断顺序。</p>
      {rows.map((row,n) => <section key={n}><h3>第 {n+1} 层</h3>{row.map(card)}</section>)}
      <h3>顺序未定或有冲突</h3>{unknown.map(card)}</>;
  }
  if (mode === 'clues') {
    const clues = items.filter(i => i.kind === 'clue');
    return <>{!clues.length && <p>还没有标记伏笔。</p>}{clues.map(i => {
      const pairs = ties.filter(t => t.accepted && ((t.type === 'echoes' && t.from === i.id) || (t.type === 'answers' && t.to === i.id)));
      return <section key={i.id}><h3>{pairs.length ? '已有回应' : '仍然开放'}</h3>{card(i)}
        {pairs.map(t => card(items.find(v => v.id === (t.from === i.id ? t.to : t.from))!))}</section>;
    })}</>;
  }
  if (mode === 'wall' || mode === 'list') return <div className={mode === 'wall' ? 'ink-grid' : 'studio-rows'}>{items.map(card)}</div>;
  if (mode === 'rule' || mode === 'feeling') {
    const data = items.filter(i => i.kind === mode);
    return data.length ? <>{data.map(card)}</> : <p>还没有对应的标注。</p>;
  }
  if (!graph.nodes.length) return <p className="meta">没有符合条件的内容。只有已确认的因果关系会出现在因果图上。</p>;
  return <div className="studio-graph"><GraphCanvas key={mode} planning runId={'topic-' + topic.id + '-' + mode}
    graph={graph} fullGraph={graph} selection={selected || null} onSelect={id => select(id ?? '')} onOpen={select}
    inflight={[]} handoff={{}} live={false} initialViewport={null} /></div>;
}
