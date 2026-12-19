import { useEffect, useRef, useState } from 'react';
import { IDEA_KINDS, IDEA_RELATIONS, IDEA_STATES, type Idea, type Topic } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { Icon } from '../workbench/Icon';
import type { Direction } from '../store';
import { directions, medium, tabs, directionIcon } from './brief';
import { IdeaViews } from './IdeaViews';
import { originName } from './topics';
import { EditNote } from './WorldEditor';
import { noteSummary } from './worldFields';

interface Props {
  topic:Topic;
  items:Idea[];
  selected:Idea[];
  toggle:(item:Idea) => void;
  adapt:(items:Idea[],direction:Direction) => void;
  locate:(id:string) => void;
  locked:boolean;
}

export function WorldMaterials({ topic, items, selected, toggle, adapt, locate, locked }: Props) {
  const [query, search] = useState('');
  const [filter, show] = useState('');
  const [editing, edit] = useState('');
  const [graph, open] = useState(false);
  const [current, focus] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const byId = new Map(items.map(i => [i.id,i]));
  const edited = topic.ideas.find(i => i.id === editing);
  const node = byId.get(current);
  const visible = items.filter(i => (!filter || (filter === 'selected' ? selected.includes(i) : medium(i.kind) === filter))
    && i.body.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  useEffect(() => {
    function keydown(e:KeyboardEvent) {
      if (e.key.toLowerCase() !== 'f' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || document.querySelector('.overlay')) return;
      e.preventDefault();
      field.current?.focus(); field.current?.select();
    }
    window.addEventListener('keydown',keydown);
    return () => window.removeEventListener('keydown',keydown);
  },[]);
  function reveal(id:string) {
    search(''); show('');
    requestAnimationFrame(() => {
      const card = document.getElementById('material-'+id);
      card?.focus({ preventScroll:true }); card?.scrollIntoView({ block:'nearest' });
    });
  }
  return <aside className="world-bank" aria-label="共享材料">
    <div className="world-line">
      <h2>共享材料 <small>{items.length}</small></h2>
      <button className="btn btn-sm" disabled={!items.length || locked} onClick={() => { focus(selected[0]?.id ?? items[0]!.id); open(true); }}>
        <Icon name="world" />关系图
      </button>
    </div>
    <div className="world-search">
      <input ref={field} className="input" type="search" aria-label="搜索材料" placeholder="搜索设定、镜头、玩法…" value={query}
        onChange={e => search(e.target.value)} />
      <select className="select" value={filter} aria-label="筛选材料" onChange={e => show(e.target.value)}>
        <option value="">全部方向</option>
        {tabs.map(tab => <option key={tab} value={tab}>{directions[tab].title}</option>)}
        <option value="selected">已选 · {selected.length}</option>
      </select>
    </div>
    <div className="world-cards">
      {!visible.length && (items.length
        ? <p className="meta">没有匹配的材料。<button className="btn-text" onClick={() => { show(''); search(''); }}>查看全部</button></p>
        : <p className="world-empty">在对话里留下的构思，以及手动补充的内容，都会出现在这里。</p>)}
      {visible.reverse().map(i => {
        const direction = medium(i.kind);
        const { name } = noteSummary(direction,i.body);
        const checked = selected.includes(i);
        const links = topic.ties.filter(t => t.accepted && t.from === i.id && byId.has(t.to));
        return <article className="world-card" data-tone={direction} id={'material-'+i.id} tabIndex={-1} key={i.id} data-selected={checked}>
          <label>
            <input type="checkbox" checked={checked} disabled={locked || i.check} onChange={() => toggle(i)} />
            <span className="world-kind"><Icon name={directionIcon(direction)} />{name || IDEA_KINDS[i.kind]}</span>
            <span className="world-author">{[originName[i.origin],IDEA_STATES[i.state],i.branch,i.time].filter(Boolean).join(' · ')}</span>
            <span className="world-body">{name ? i.body.slice(i.body.indexOf('\n')+1) : i.body}</span>
          </label>
          {!!links.length && <div className="world-links">{links.map(t => {
            const target = byId.get(t.to)!;
            const kind = medium(target.kind);
            const { text } = noteSummary(kind,target.body);
            return <button key={t.id} onClick={() => reveal(t.to)} title={text}>
              <Icon name="reply" />{IDEA_RELATIONS[t.type]} · {directions[kind].title}　{text.slice(0,40)}
            </button>;
          })}</div>}
          <div className="world-actions">
            {i.check ? <strong className="warning-text">需复核</strong> : <select value="" aria-label="从这条材料继续" disabled={locked}
              onChange={e => adapt([i],e.target.value as Direction)}>
              <option value="" disabled>从这里继续</option>
              {tabs.filter(t => t !== direction).map(t => <option value={t} key={t}>{directions[t].action}</option>)}
            </select>}
            <span className="spacer" />
            {i.origin !== 'source' && !i.check && <button disabled={locked} onClick={() => edit(i.id)}>修改</button>}
            <button disabled={locked} onClick={() => locate(i.id)}>{i.check ? '去复核' : '查看详情'}</button>
          </div>
        </article>;
      })}
    </div>
    <p className="meta">只显示可选用的材料。一次性摘录与私密内容留在原处。</p>
    {edited && <EditNote topic={topic} items={items} item={edited} close={() => edit('')} />}
    {graph && <Modal title="材料关系图" width={1040} onClose={() => open(false)}>
      <div className="modal-body ink-flow world-graph">
        <IdeaViews topic={topic} items={items} mode="graph" selected={current} select={focus} />
        {node && <div className="world-node">
          <b>{IDEA_KINDS[node.kind]} · {IDEA_STATES[node.state]}{node.check && ' · 需复核'}</b>
          <p>{node.body}</p>
          <div className="ink-actions">
            <button className="btn btn-primary" disabled={node.check || locked}
              onClick={() => toggle(node)}>{selected.includes(node) ? '移出选择' : '选为材料'}</button>
            <button className="btn" onClick={() => locate(node.id)}>查看详情</button>
          </div>
        </div>}
      </div>
    </Modal>}
  </aside>;
}
