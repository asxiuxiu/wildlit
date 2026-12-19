import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IDEA_KINDS, MediaFrameSchema, type Idea, type MediaFrame, type Topic } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { CopyButton } from '../components/DiscussionControls';
import { api } from '../lib/api';
import { type Direction, useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { mediaKey, readDraft, useMediaJobs } from './mediaSession';
import { frameSources, FramePicker, FrameThumb, referenceKey, resolveFrame } from './MediaPreview';
import { inOrder, sequence } from './arrangement';
import { medium, promptFor } from './brief';
import { parseNote } from './worldFields';
import { EditNote } from './WorldEditor';
import { originName, readLocal, storeLocal } from './topics';
import '../styles/review.css';

type Shots = {first?:MediaFrame;last?:MediaFrame};
type Slot = keyof Shots;
const labels = {first:'首帧',last:'尾帧'} as const;
export const reviewName = {world:'设定集',novel:'情节提纲',image:'画面构思',video:'分镜表',game:'游戏清单'};

function readFrames(key:string):Record<string,Shots> {
  try {
    const dict:Record<string,Shots> = {};
    for (const [id,entry] of Object.entries(JSON.parse(readLocal(key) || '{}') as Record<string,Shots>)) {
      if (/^[0-9a-f-]{36}$/i.test(id)) dict[id] = {first:MediaFrameSchema.safeParse(entry?.first).data,last:MediaFrameSchema.safeParse(entry?.last).data};
    }
    return dict;
  } catch { return {}; }
}

interface Props {
  topic:Topic; direction:Direction; branch:string; base:string; items:Idea[];
  original:(turnId:string)=>void;
  adapt:(items:Idea[],next:Direction)=>void;
  onMedia:(type:'video'|'image',initial:string,fromIdeas?:string[])=>void;
  download:(items:Idea[],topic:Topic)=>void;
}

export function WorldReview({topic,direction,branch,base,items,original,adapt,onMedia,download}:Props) {
  const id = topic.id;
  const pending = useMediaJobs(state => !!state[id]?.pending);
  const video = direction === 'video';
  const novel = direction === 'novel';
  const game = direction === 'game';
  const path = base+':review:'+branch+':'+direction;
  const framesKey = path+':frames';
  const [filter, show] = useState('');
  const [order, arrange] = useState(() => readLocal(path).split(',').filter(Boolean));
  const [editing, edit] = useState('');
  const [frames, setFrames] = useState(() => readFrames(framesKey));
  const [picker, pick] = useState<{id:string;slot:Slot}>();
  const [replace, ask] = useState<Idea>();
  const assets = useQuery({queryKey:mediaKey(id), queryFn:()=>api.mediaAssets(id),enabled:video,gcTime:0,staleTime:0});
  const refs = useQuery({queryKey:referenceKey(id),queryFn:()=>api.studioReferences(id),enabled:video,gcTime:0,staleTime:0});
  const sources = frameSources(refs.data ?? [],assets.data ?? []);
  const all = items.filter(i => medium(i.kind) === direction && !i.check);
  const rows = inOrder(all,order).map(item => ({item,...parseNote(direction,item.body)}));
  const visible = rows.filter(r => !game || !filter || (r.template || '玩法') === filter);
  const timing = video ? sequence(rows.map(r => r.item)) : undefined;
  const edited = all.find(i => i.id === editing);
  const target = base + ':media:' + branch + ':video';
  function warn() {
    useUi.getState().showToast({message:'本机空间不足，未能保存。请清理存储空间后重试。'});
  }
  function move(index:number,step:number) {
    const ids = rows.map(r => r.item.id);
    const at = ids.indexOf(visible[index]!.item.id);
    const to = ids.indexOf(visible[index+step]!.item.id);
    [ids[at],ids[to]] = [ids[to]!,ids[at]!];
    if (storeLocal(path,ids.join(','))) arrange(ids);
    else warn();
  }
  function frame(id:string,slot:Slot,value?:MediaFrame) {
    const next = {...frames,[id]:{...frames[id],[slot]:value}};
    if (storeLocal(framesKey,JSON.stringify(next))) { setFrames(next); pick(undefined); }
    else warn();
  }
  function send(item:Idea, confirmed=false) {
    if (useMediaJobs.getState()[id]?.pending || !all.includes(item)) { ask(undefined); return; }
    const pair = frames[item.id] ?? {};
    const current = readDraft(target);
    if (current.first || current.last || current.prompt) {
      if (!confirmed) { ask(item); return; }
    }
    // 完整替换需确认，不能悄悄沿用上一个镜头的帧。
    if (!storeLocal(target,JSON.stringify({...current,first:pair.first,last:pair.last,prompt:promptFor(item),fromIdeas:[item.id]}))) { warn(); return; }
    onMedia('video','');
  }
  return <section className="review-board" aria-label={reviewName[direction]}>
    <header>
      <h2>{reviewName[direction]} · {visible.length}</h2>
      {video && all.length>0 && <b>{timing?.total ? '合计 '+timing.total+' 秒' : '部分镜头时长待定'}</b>}
      {game && <div className="world-toggle">{['','玩法','素材','对白'].map(k => <button key={k} aria-pressed={k === filter} onClick={() => show(k)}>{k || '全部'}</button>)}</div>}
      <span className="spacer" />
      {!!visible.length && <>
        <CopyButton label={novel ? '复制提纲' : '复制全部提示词'} text={visible.map(({item}) =>
          novel ? item.body : promptFor(item)).join('\n\n')} />
        <button className="btn btn-sm" onClick={() => download(visible.map(r => r.item),topic)}>导出所列 {visible.length} 条</button>
      </>}
    </header>
    <p className="meta">{items.some(i => i.check) && '待复核的材料暂时隐藏。'}{video ? '顺序和配图只保存在本机。' : '顺序只保存在本机。'}</p>
    {video && (assets.isError || refs.isError) && <button className="btn" onClick={() => { void assets.refetch(); void refs.refetch(); }}>图片列表加载失败，重试</button>}
    {!visible.length && <p className="review-empty">这里还没有内容。在「补充与导出」中添加{filter || ({world:'设定',novel:'场景',image:'画面',video:'镜头',game:'玩法'})[direction]}。</p>}
    <div className="review-pages">
      {visible.map(({item,template,values},index) => {
        const shot = timing?.shots[index];
        const pair = frames[item.id];
        const missing = !!pair && (Object.keys(labels) as Slot[]).some(k => pair[k] && !resolveFrame(pair[k],sources));
        return <article key={item.id}>
          <header><b>{String(index+1).padStart(2,'0')}</b>{template || IDEA_KINDS[item.kind]}
            {shot?.start !== undefined && <span>从 {shot.start} 秒开始</span>}
            <span className="spacer"/><small>{originName[item.origin]}</small>
            <button className="icon-button" aria-label={'上移第 '+(index+1)+' 条'} disabled={!index} onClick={() => move(index,-1)}><Icon name="send"/></button>
            <button className="icon-button" aria-label={'下移第 '+(index+1)+' 条'} disabled={index === visible.length-1} onClick={() => move(index,1)}><Icon name="arrowDown"/></button>
          </header>
          {video && <div className="review-frames" data-empty={!pair?.first && !pair?.last} data-first-only={!!pair?.first && !pair.last && !missing}>
            {(Object.keys(labels) as Slot[]).map(slot => {
              const source = resolveFrame(pair?.[slot],sources);
              return <div key={slot}><button aria-label={'镜头 '+(index+1)+' 选择'+labels[slot]} onClick={() => pick({id:item.id,slot})}>
                {source ? <FrameThumb source={source}/> : <Icon name="plus"/>}
                <span>{labels[slot]}{!source && pair?.[slot] && !refs.isPending && !assets.isPending && '已变化，请重选'}</span>
              </button>{pair?.[slot] && <button className="icon-button" aria-label={'移除第 '+(index+1)+' 条'+labels[slot]} onClick={() => frame(item.id,slot)}><Icon name="close"/></button>}</div>;
            })}
          </div>}
          <dl>{Object.entries(values).map(([key,value]) => <div key={key}>{template && <dt>{key}</dt>}<dd>{value}</dd></div>)}</dl>
          <footer>
            <button className="btn-text" onClick={() => edit(item.id)}>编辑内容</button>
            {item.adopted && item.turns[0] && <button className="btn-text" onClick={() => original(item.turns[0]!)}>回看原话</button>}
            <span className="spacer"/>
            <CopyButton label={video ? '复制镜头提示词' : novel ? '复制构思提示词' : '复制提示词'} text={promptFor(item)} />
            {video ? <button className="btn btn-sm" disabled={missing || pending} onClick={() => send(item)}>{pending ? '影像生成中' : '带到影像'}<Icon name="right"/></button> :
              <button className="btn btn-sm" onClick={() => onMedia('image',direction === 'image' ? promptFor(item) : item.body,[item.id])}>带到影像<Icon name="right"/></button>}
            <button className="btn btn-ghost btn-sm" onClick={() => adapt([item],video ? 'game' : 'video')}>{video ? '延伸为玩法' : '延伸为分镜'}<Icon name="right"/></button>
          </footer>
        </article>;
      })}
    </div>
    {edited && <EditNote topic={topic} item={edited} items={items} close={() => edit('')}/>}
    {picker && <FramePicker topicId={id} label={labels[picker.slot]} sources={sources}
      choose={value => frame(picker.id,picker.slot,value)} close={() => pick(undefined)}/>}
    {replace && <Modal title="换用这个镜头？" onClose={() => ask(undefined)} initialFocus="[data-cancel]">
      <div className="modal-body">
        <p>影像页已有视频草稿。换用后，镜头描述和首尾帧都会替换，已生成的作品会保留。</p>
        <p className="meta">此操作只改本机草稿。你可以在影像页检查并确认发送。</p>
      </div>
      <div className="modal-actions">
        <button className="btn" data-cancel onClick={() => ask(undefined)}>取消</button>
        <button className="btn btn-primary" onClick={() => send(replace,true)}>替换视频草稿</button>
      </div>
    </Modal>}
  </section>;
}
