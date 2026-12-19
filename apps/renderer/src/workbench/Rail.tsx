import { useEffect, useState } from 'react';
import type { TopicDirectoryEntry } from '@inkframe/shared';
import { useUi, type View } from '../store';
import { useTopicDirectory } from '../studio/topics';
import { DirectoryMore } from '../studio/DirectoryMore';
import { useTopicRuns } from '../studio/runs';
import { relativeTime } from '../lib/format';
import { modifier } from '../lib/shortcut';
import { Modal } from '../components/Modal';
import { Icon } from './Icon';
import mark from '../../../desktop/assets/inkframe.svg';

function Search({close}:{close:()=>void}) {
  const [text,write] = useState('');
  const [archived,include] = useState(false);
  const q = text.toLocaleLowerCase().trim();
  const matches = useTopicDirectory({scope:archived ? 'all' : 'active',search:'conversation',query:q});
  const [submitted,submit] = useState(false);
  function open(topic:TopicDirectoryEntry) {
    close();
    useUi.getState().setView({kind:'studio',purpose:topic.purpose,id:topic.id,target:topic.hit?.id,branch:topic.hit?.branch});
  }
  useEffect(() => {
    if (!submitted || matches.isPending) return;
    submit(false);
    if (matches.items[0]) open(matches.items[0]);
  },[submitted,matches.isPending]);
  return <Modal title="搜索对话" onClose={close} initialFocus="input[type=search]" width={580}>
    <div className="modal-body desk-find">
      <input type="search" className="input" placeholder="搜索对话、笔记和构思内容" aria-label="搜索对话内容" value={text}
        maxLength={6000} onChange={e=>{submit(false);write(e.target.value);}} onKeyDown={e=>{
          if (e.key==='Enter' && !e.nativeEvent.isComposing) submit(true);
        }}/>
      <label className="choice"><input type="checkbox" checked={archived} onChange={e=>{submit(false);include(e.target.checked);}}/> 包含已归档</label>
      {matches.isSuccess && !matches.items.length && <p className="meta">{q?'没有匹配的对话。':'还没有对话。'}</p>}
      {matches.items.map(item=><button key={item.id} onClick={()=>open(item)}>
        <span>{item.title}{item.archived && ' · 已归档'}</span>
        {item.hit && <small>{item.hit.excerpt}</small>}
      </button>)}
      <DirectoryMore directory={matches}/>
    </div>
  </Modal>;
}

export function Rail() {
  const view = useUi(s=>s.view);
  const current = useUi(s=>s.activeTopic);
  const setView = useUi(s=>s.setView);
  const topics = useTopicDirectory();
  const pending = useTopicRuns(s=>s.pending);
  const [search,find] = useState(false);
  const [more,expand] = useState(false);
  const id = view.kind==='studio' ? current ?? view.id : ['world','media','trails'].includes(view.kind) && 'id' in view ? view.id : '';
  const recent = topics.items;
  const empty = view.kind==='studio' && view.purpose==='collect' && !id && !view.planId && !view.sources?.length;
  function fresh() {
    const trigger = document.activeElement;
    if (!empty) setView({kind:'home'});
    // 下一帧之前可能已经用键盘进入了模型或新闻菜单，不能把焦点抢回输入框。
    requestAnimationFrame(() => {
      if (document.activeElement === trigger || document.activeElement === document.body) {
        document.getElementById('studio-input')?.focus();
      }
    });
  }
  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if (e.isComposing||e.repeat||e.altKey||!(e.metaKey||e.ctrlKey)||document.querySelector('.overlay, :popover-open')) return;
      const key=e.key.toLowerCase();
      if (key==='k'||(key==='f' && view.kind==='studio')) {e.preventDefault();find(true);}
      if (key==='n') {e.preventDefault();fresh();}
    }
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  });
  function item(name:string,icon:Parameters<typeof Icon>[0]['name'],to:View|(()=>void),active=false,key='') {
    return <button type="button" className="rail-item" title={name+(key?' · '+modifier+key:'')} aria-label={name}
      aria-current={active?'page':undefined} onClick={()=>typeof to==='function'?to():setView(to)}>
      <Icon name={icon}/><span>{name}</span>{key&&<kbd>{modifier}{key}</kbd>}
    </button>;
  }
  return <nav className="rail" aria-label="主导航" tabIndex={-1} data-region="navigation">
    <button className="brand" onClick={fresh} title="新对话" aria-label="返回首页"><img src={mark} alt=""/>象外 <span>WILDLIT</span></button>
    <div className="rail-stack">
      {item('新对话','newChat',fresh,false,'N')}
      {item('搜索对话','search',()=>find(true),false,'K')}
      {item('灵感脉络','trail',{kind:'trails'},view.kind==='trails')}
      {item('书库','library',{kind:'library'},['library','book','import','reader','analysis','reslice','outline'].includes(view.kind))}
      {item('我的积累','bookmark',{kind:'collection'},view.kind==='collection')}
      <button className="rail-item rail-more" aria-label="更多" title="更多" aria-expanded={more} onClick={()=>expand(!more)}><Icon name="more"/><span>更多</span></button>
      {more && <div className="rail-more-items">
        {item('我的方法','method',{kind:'method'},view.kind==='method')}
        {item('手稿与章纲','note',{kind:'progress'},['progress','plan'].includes(view.kind))}
        {item('最近记录','records',{kind:'records'},view.kind==='records')}
      </div>}
    </div>
    <div className="rail-recent">
      <div>最近对话</div>
      {topics.isSuccess && !recent.length && <p>还没有对话</p>}
      {recent.map(t=><button className="rail-line" key={t.id} aria-current={t.id===id?'page':undefined}
        title={t.title} onClick={()=>{
          if (view.kind==='studio' && t.id===id) document.getElementById('studio-input')?.focus();
          else setView({kind:'studio',purpose:t.purpose,id:t.id});
        }}><span>{t.title}</span><small>{pending[t.id]?'回复中':relativeTime(t.updatedAt)}</small></button>)}
      <DirectoryMore directory={topics}/>
    </div>
    <footer>{item('数据与设置','settings',{kind:'settings'},view.kind==='settings')}</footer>
    {search && <Search close={()=>find(false)}/>}
  </nav>;
}
