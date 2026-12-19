import { useEffect, useRef, useState } from 'react';
import { workItems, type Idea, type Topic } from '@inkframe/shared';
import { CopyButton } from '../components/DiscussionControls';
import { useUi, type Direction } from '../store';
import { Icon } from '../workbench/Icon';
import { directionIcon, directions, materialPack, mediaDescription, medium, productionBrief, tabs } from './brief';
import { readLocal, storeLocal } from './topics';
import { WorldReview, reviewName } from './WorldReview';
import { WorldEditor } from './WorldEditor';
import { WorldMaterials } from './WorldMaterials';
import { noteSummary } from './worldFields';
import '../styles/world.css';

interface Props {
  topic:Topic;
  branch:string;
  base:string;
  draft:string;
  direction?:Direction;
  preview?:boolean;
  close:(turnId?:string) => void;
  locate:(id:string) => void;
  onDraft:(value:string) => void;
  onMedia:(type:'image'|'video',initial:string,fromIdeas?:string[]) => void;
  onReferences:() => void;
  onBranch:(branch:string) => void;
}

function download(items: Idea[], topic: Topic) {
  const file = document.createElement('a');
  const pack = JSON.stringify(materialPack(items,topic.ties),null,2);
  const url = URL.createObjectURL(new Blob([pack],{ type:'application/json' }));
  file.download = 'WILDLIT-素材与语料.json';
  file.href = url;
  file.click();
  window.setTimeout(() => URL.revokeObjectURL(url),60_000);
}

function Production({ topic, direction, selected, draft, onDraft, onMedia, disabled }:
  Pick<Props,'topic'|'draft'|'onDraft'|'onMedia'> & { direction:Direction; selected:Idea[]; disabled:boolean }) {
  const tasks = Object.entries(directions[direction].tasks);
  const [taskIndex, setTask] = useState(0);
  const brief = productionBrief(tasks[taskIndex]![1],selected);
  const combined = [draft,brief].filter(Boolean).join('\n\n');
  const description = mediaDescription(selected);
  const from = selected.map(i => i.id);
  return <section className="world-production">
    <div className="world-line">
      <h2>交付提示词 <small>{selected.length} 条材料</small></h2>
      <select id="world-task" aria-label="交付用途" className="select" value={taskIndex} onChange={e => setTask(Number(e.target.value))}>
        {tasks.map(([name],idx) => <option key={name} value={idx}>{name}</option>)}
      </select>
    </div>
    {brief ? <pre aria-label="交付提示词内容">{brief}</pre> :
      <p>在材料中勾选想带走的内容，这里会整理出提示词。</p>}
    <div className="ink-actions">
      {brief && <CopyButton text={brief} label="复制交付提示词" />}
      <button className="btn btn-sm" disabled={!brief || disabled || combined.length>6000} onClick={() => onDraft(combined)}>加入对话草稿</button>
      <button className="btn btn-sm" disabled={!brief} title="下载勾选材料的文字、结构字段和材料间已确认的关系" onClick={() => download(selected,topic)}>
        <Icon name="import" />导出素材与语料
      </button>
    </div>
    {combined.length>6000 && <p role="alert">合并草稿将超过 6000 字。请减少选择，或复制交付提示词。</p>}
    <div className="ink-actions world-media-actions">
      <button className="btn" disabled={disabled || description.length>12000 || from.length>24} onClick={() => onMedia('image',description,from)}>
        <Icon name="frames" />图像参考
      </button>
      <button className="btn" disabled={disabled || description.length>12000 || from.length>24} onClick={() => onMedia('video',description,from)}>
        <Icon name="video" />视频参考
      </button>
      <span className="meta">仅带入所选文字，发送前可修改</span>
    </div>
    {from.length>24 && <p role="alert">一次最多带入 24 条关联材料。</p>}
    {description.length>12000 && <p role="alert">生成描述最多 12000 字，请减少选择。</p>}
  </section>;
}

export function World({ topic,branch,base,draft,close,locate,onDraft,onReferences,onMedia,onBranch,direction:given,preview }: Props) {
  const path = base + ':world:' + branch + ':';
  const items = workItems(topic,branch);
  const direction = given ?? tabs.find(k => k === readLocal(path+'tab')) ?? medium(items.at(-1)?.kind ?? 'intent');
  const shown = tabs.filter(tab => tab === direction || items.some(i => medium(i.kind)===tab));
  const other = tabs.filter(tab => !shown.includes(tab));
  const [picked, pick] = useState<string[]>(() => readLocal(path+'picked').split(',').filter(Boolean));
  const [review, setReview] = useState(preview ?? items.some(i => medium(i.kind) === direction && !i.check));
  const [source, setSource] = useState(false);
  const [saving, save] = useState(false);
  const [unsaved, warn] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const locked = saving || unsaved;
  const available = new Map(items.filter(i => !i.check).map(i => [i.id,i]));
  const selected = picked.flatMap(id => available.get(id) ?? []);
  const ids = selected.map(i => i.id);
  useEffect(() => {
    storeLocal(path+'tab',direction);
    if (!given) useUi.setState(({ view }) => view.kind === 'world' && view.id === topic.id ? { view:{ ...view,direction } } : {});
  },[path,direction,given,topic.id]);
  function select(next:string[], derive = false) {
    pick(next);
    storeLocal(path+'picked',next.join(','));
    setSource(derive);
  }
  function toggle(item:Idea) {
    select(ids.includes(item.id) ? ids.filter(id => id !== item.id) : [...ids,item.id]);
  }
  function change(tab:Direction) {
    if (locked) return;
    useUi.setState(({ view }) => view.kind === 'world' && view.id === topic.id ? { view:{ ...view,direction:tab } } : {});
  }
  function adapt(sources:Idea[], tab:Direction) {
    setReview(false);
    select(sources.map(i => i.id),true);
    change(tab);
    requestAnimationFrame(() => {
      const note = stage.current?.querySelector('textarea');
      note?.scrollIntoView({ block:'nearest' });
      note?.focus({ preventScroll:true });
    });
  }
  function saved(item:Idea) {
    select([...ids,item.id]);
  }
  return <section className="world" data-tone={direction} aria-label="构思稿">
    <div className="world-shell">
      <header className="world-heading">
        <h1 title={topic.title}><span>构思稿</span>{topic.title}</h1>
        {!!topic.branches.length && <select aria-label="构思范围" className="select" value={branch} disabled={locked} onChange={e => onBranch(e.target.value)}>
          <option value="">主线</option>
          {topic.branches.map(name => <option key={name} value={name}>分支 · {name}</option>)}
        </select>}
        <button className="btn btn-ghost" disabled={locked} onClick={onReferences}><Icon name="frames" />参考板</button>
        <button className="btn btn-ghost" disabled={locked} onClick={() => useUi.getState().setView({kind:'trails',id:topic.id})}>
          <Icon name="world" />脉络
        </button>
        <button className="btn btn-ghost" disabled={locked} onClick={() => close()}><Icon name="chat" />回到对话</button>
      </header>
      <div className="world-directions" role="group" aria-label="构思稿分类">
        {shown.map(tab => <button key={tab} aria-label={directions[tab].title} aria-pressed={direction === tab}
          disabled={locked} onClick={() => { setSource(false); change(tab); }}>
          {directions[tab].title}
          <span>{items.filter(i => medium(i.kind) === tab).length}</span>
        </button>)}
        {!!other.length && <select className="world-add-direction" aria-label="延伸构思" value="" disabled={locked} onChange={e => {
          setSource(false); setReview(false); change(e.target.value as Direction);
        }}>
          <option value="" disabled>延伸到…</option>
          {other.map(tab => <option key={tab} value={tab}>{directions[tab].title}</option>)}
        </select>}
        <div className="spacer"/>
        <button className="btn btn-ghost" disabled={locked} onClick={() => setReview(!review)}>
          <Icon name={review ? 'newChat' : directionIcon(direction)}/>{review ? '补充与导出' : reviewName[direction]}
        </button>
      </div>
      {review ? <WorldReview key={direction} original={close} {...{topic,branch,base,direction,items,adapt,onMedia,download}}/> : <div className="world-columns">
        <div className="world-stage" ref={stage}>
          {!!selected.length && <section className="world-selected">
            <div className="world-line">
              <strong>{source ? '从这里继续' : '已选材料'} · {selected.length}</strong>
              <button className="btn-text" disabled={locked} onClick={() => select([])}>清空选择</button>
            </div>
            <div className="world-chips">
              {selected.map(i => {
                const tab = medium(i.kind);
                const { text } = noteSummary(tab,i.body);
                return <button key={i.id} disabled={locked} onClick={() => toggle(i)}
                  data-tone={tab} title={i.body} aria-label={'移出选择 · '+text.slice(0,24)}>
                  <Icon name={directionIcon(tab)} /><span>{text}</span><Icon name="close" />
                </button>;
              })}
            </div>
            {!source && <select className="world-add-direction" value="" disabled={locked} aria-label="从所选材料继续"
              onChange={e => adapt(selected,e.target.value as Direction)}>
              <option value="" disabled>从所选材料继续…</option>
              {tabs.map(tab => <option key={tab} value={tab}>{directions[tab].action}</option>)}
            </select>}
          </section>}
          <WorldEditor key={direction} {...{ topic,branch,path,direction,selected,source,setSource,saved,saving,save,unsaved,warn }} />
          <Production key={'output-'+direction} {...{ topic,direction,selected,draft,onDraft,onMedia }} disabled={locked} />
        </div>
        <WorldMaterials {...{ topic,items,selected,toggle,adapt,locate,locked }} />
      </div>}
    </div>
  </section>;
}
