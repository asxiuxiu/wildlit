import { useRef, useId, useState } from 'react';
import type { Guide } from '../store';
import { Icon } from '../workbench/Icon';
import { Modal } from '../components/Modal';

export const approaches = {
  novel:{name:'小说构思',icon:'novel',hint:'视角、人物选择与留白',
    start:'想把这里的感觉写成小说。先陪我想清楚一个关键选择，正文留给我写。',
    steps:[
      ['谁在看','换一个叙述视角，读者知道的事情会有什么不同？只谈构思。'],
      ['人物的选择','这个人最想要什么？帮我找到一个让他犹豫的具体代价。'],
      ['结构与留白','把我们谈妥的情节按因果排一下，指出哪些信息可以晚些揭开，别写正文。'],
      ['给自己的写作提纲','给我一份写作提纲，列出已确定的视角、人物、场景目的、冲突和待定问题。正文由我自己写。'],
    ]},
  image:{name:'画面构思',icon:'frames',hint:'取景、光线与视觉参考',
    start:'我想从这里找一幅画面。先试两种构图，只换一个细节，让我看看感觉有什么不同。',
    steps:[
      ['构图','主体放在画面哪里？前景和负空间各自能讲什么？'],
      ['光线与材质','帮我找一个具体的光源、色温和材质来传达这种感觉。'],
      ['绘图提示词','按我们选中的画面写一段能直接交给绘图工具的提示词，写明构图、光源、风格和要避开的东西。'],
    ]},
  video:{name:'视频构思',icon:'video',hint:'分镜、运镜、声画与首尾帧',
    start:'想把刚才聊的拍成一段短片。先从观众应该看见或听见的第一个细节开始，和我一起想。',
    steps:[
      ['声画节奏','哪个瞬间适合停一拍？试试让声音先于画面出现，比较一下效果。'],
      ['拆成分镜','把刚才的想法拆成可拍的分镜。逐镜写出时长、景别、运镜、动作、声音和切点。'],
      ['首尾帧','请设计这段镜头的首尾帧和中间动作，说明人物与光线怎样衔接。'],
      ['逐镜提示词','整理好我们确认的内容，分别给出各镜头可用于外部视频模型的提示词。保留一致性约束和时长。'],
    ]},
  game:{name:'游戏构思',icon:'game',hint:'操作、代价、反馈和素材',
    start:'如果想让玩家亲手经历刚才那一刻，哪个选择最值得交到他手里？先聊这一个动作。',
    steps:[
      ['核心操作','用一次具体操作试试，玩家需要看到什么、能改变什么？'],
      ['反馈与代价','推演一次选择的代价、即时反馈、长期后果和失败后的重试。'],
      ['素材与对白','按触发条件整理角色对白和场景素材说明，标明需要的状态与变体。'],
      ['原型说明','整理一份能交给外部开发工具的原型提示词，含输入、状态变化、素材与验收步骤。先不写代码。'],
    ]},
} as const;

export function GuideControl({guide,disabled,choose,append}:{
  guide?:Guide; disabled:boolean; choose:(next?:Guide)=>void; append:(text:string)=>void;
}) {
  const id=useId();
  const panel=useRef<HTMLDivElement>(null);
  const current = guide && approaches[guide];
  function close() { panel.current?.hidePopover(); }
  return <>
    <button className="guide-button" title={current?'调整构思方向':'把这段对话慢慢发展成构思'} popoverTarget={id} disabled={disabled}>
      <Icon name={current?.icon ?? 'trail'}/>{current?.name ?? '展开构思'}<Icon name="chevronDown"/>
    </button>
    <div className="guide-pop" id={id} popover="auto" ref={panel}>
      {current && <>
        {current.steps.map(([name,text])=><button key={name} onClick={()=>{close();append(text);}}>
          <Icon name="arrowUpRight"/>{name}
        </button>)}
        <hr/>
      </>}
      {(Object.keys(approaches) as Guide[]).filter(k=>k!==guide).map(k=>{
        const item=approaches[k];
        return <button key={k} onClick={()=>{close();choose(k);}} aria-label={item.name}>
          <Icon name={item.icon}/><span>{item.name}<small>{item.hint}</small></span>
        </button>;
      })}
      {guide && <button onClick={()=>{close();choose();}}><Icon name="chat"/>回到闲聊</button>}
    </div>
  </>;
}

export function Fork({create,close}:{create:(name:string)=>Promise<void>; close:()=>void}) {
  const [name,write]=useState('');
  const [error,fail]=useState('');
  const [pending,wait]=useState(false);
  return <Modal title="从这里分岔" onClose={()=>{if (!pending) close();}} initialFocus="input" width={426}>
    <form onSubmit={async e=>{
      e.preventDefault();
      if (!name.trim() || pending) return;
      wait(true);
      try { await create(name.trim()); }
      catch(e) { fail(e instanceof Error ? e.message : '不能创建分支，请重试。'); wait(false); }
    }}>
      <div className="modal-body ink-flow">
        <p>新分支从这一轮接着聊，原来的走向会保留。</p>
        <input className="input" aria-label="分支名称" placeholder="给这条思路起个名字" maxLength={80} value={name} onChange={e=>write(e.target.value)}/>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn" type="button" disabled={pending} onClick={close}>取消</button>
        <button className="btn btn-primary" type="submit" disabled={pending||!name.trim()}>沿新分支继续</button>
      </div>
    </form>
  </Modal>;
}
