import { useState } from 'react';
import { IDEA_RELATIONS, IDEA_STATES, type Topic } from '@inkframe/shared';
import { originName } from './topics';

function differing<T extends { id:string }>(items:T[], other:T[], all:boolean) {
  if (all) return items;
  const byId = new Map(other.map(item => [item.id, item]));
  return items.filter(item => JSON.stringify(item) !== JSON.stringify(byId.get(item.id)));
}

function Version({ label, version, other, all }: { label:string; version:Topic; other:Topic; all:boolean }) {
  const turns = differing(version.turns, other.turns, all);
  const ideas = differing(version.ideas, other.ideas, all);
  const ties = differing(version.ties, other.ties, all);
  const names = new Map(version.ideas.map(idea => [idea.id, idea.body]));
  return <article className="source-piece">
    <strong>{label} · {version.title}</strong>
    <small className="meta">{new Date(version.updatedAt).toLocaleString('zh-CN')} · {version.turns.length} 轮</small>
    {version.question && <p>留给下次的问题 · {version.question}</p>}
    {!!version.branches.length && <p>分支 · {version.branches.join('、')}</p>}
    {turns.map(t => <div key={t.id}>
      <small className="meta">{t.branch || '主线'} · 我{t.cleared ? ' · 已清理关联内容' : t.excluded ? ' · 已排除' : ''}</small>
      <p>{t.message}</p>
      {t.answer && <><small className="meta">AI · {t.personaName || t.model || '助手'}</small><p>{t.answer}</p></>}
    </div>)}
    {ideas.map(i => <div key={i.id}>
      <small className="meta">{originName[i.origin]} · {IDEA_STATES[i.state]}{i.branch && ' · ' + i.branch}</small>
      <p>{i.body}</p>
    </div>)}
    {ties.map(t => <p key={t.id}>{names.get(t.from)} · {IDEA_RELATIONS[t.type]} · {names.get(t.to)}<br/>{t.note}</p>)}
    {!all && !turns.length && !ideas.length && !ties.length && <p>这一版没有不同的对话、想法或关系。</p>}
  </article>;
}

export function TopicSyncConflicts({ topic }: { topic:Topic }) {
  const [expanded, expand] = useState(false);
  const [index, select] = useState(0);
  const [all, showAll] = useState(false);
  const copies = topic.syncConflicts;
  if (!copies?.length) return null;
  const copy = copies[index] ?? copies[0]!;
  return <section className="ink-flow">
    <div className="ink-actions">
      <button className="btn btn-sm" aria-expanded={expanded} type="button" onClick={() => expand(!expanded)}>
        {expanded ? '收起对照' : '核对同步冲突'} · {copies.length} 份副本
      </button>
    </div>
    {expanded && <>
      <p>两台设备分别改过这个话题。副本只供回看，不参与回想或模型对话。同步遇到新冲突时会取消本机对此话题的联想和回想授权。</p>
      {copies.length > 1 && <select className="select" aria-label="选择同步副本" value={index} onChange={e => select(Number(e.target.value))}>
        {copies.map((item, n) => <option key={n} value={n}>副本 {n + 1} · {new Date(item.updatedAt).toLocaleString('zh-CN')}</option>)}
      </select>}
      <label className="choice"><input type="checkbox" checked={all} onChange={e => showAll(e.target.checked)} />显示两版相同的内容</label>
      <div className="ink-compare">
        <Version label="当前" version={topic} other={copy} all={all}/>
        <Version label="只读副本" version={copy} other={topic} all={all}/>
      </div>
    </>}
  </section>;
}
