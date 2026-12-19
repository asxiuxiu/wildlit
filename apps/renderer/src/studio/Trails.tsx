import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IDEA_RELATIONS, IDEA_STATES, type Idea, type MediaAsset, type StudioReference, type Topic, type TopicSource, type TopicTurn } from '@inkframe/shared';
import { openMaterial } from '../collection/Materials';
import { CopyButton } from '../components/DiscussionControls';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { api, ApiError } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { develop } from './develop';
import { materialName, medium } from './brief';
import { FrameThumb, referenceKey } from './MediaPreview';
import { mediaKey } from './mediaSession';
import { NewsSources } from './TopicNews';
import { OriginLine } from './Origin';
import { useTopicRuns } from './runs';
import { originName, useMemory, useTopic, useTopicDirectory } from './topics';
import { DirectoryMore } from './DirectoryMore';
import { RecalledSources } from './Recall';
import { filters, guideName, revisions, timeline, trailPage, trailWindow, visibleIdeas, type Event } from './trailModel';
import '../styles/trails.css';

function resume(topic:Topic,branch?:string,target?:string,returnTo = topic.id) {
  useUi.getState().setView({kind:'studio',purpose:topic.purpose,id:topic.id,branch,target,back:{kind:'trails',id:returnTo}});
}

export function Trails({id}:{id?:string}) {
  const [query,search] = useState('');
  const [scope,setScope] = useState('');
  const [open,toggle] = useState(!id);
  const field = useRef<HTMLInputElement>(null);
  const directory = useTopicDirectory({
    scope:scope === 'archive' ? 'archived' : query.trim() ? 'all' : 'active',
    purpose:scope === 'collect' || scope === 'plan' ? scope : undefined,
    search:'trail', query:query.trim(),
  });
  const filtered = directory.items;
  const selected = id && ((!query.trim() && !scope) || filtered.some(t => t.id === id)) ? id : filtered[0]?.id;
  const current = useTopic(selected);
  const focusTitle = useRef(false);
  useEffect(() => {
    if (focusTitle.current && current.data) {
      focusTitle.current = false;
      document.getElementById('trail-title')?.focus({preventScroll:true});
    }
  },[current.data,open]);
  useEffect(() => { if (!id) toggle(true); },[id]);
  useEffect(() => {
    function find(e:KeyboardEvent) {
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f' || document.querySelector('.overlay, :popover-open')) return;
      e.preventDefault();
      toggle(true);
      requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
    }
    window.addEventListener('keydown',find);
    return () => window.removeEventListener('keydown',find);
  },[]);
  function select(t:Pick<Topic,'id'>) {
    focusTitle.current = true;
    useUi.setState({view:{kind:'trails',id:t.id}});
    toggle(false);
    if (current.data?.id === t.id) {
      focusTitle.current = false;
      requestAnimationFrame(() => document.getElementById('trail-title')?.focus({preventScroll:true}));
    }
  }
  return <div className="trails" data-testid="trails" data-list={open || !selected || current.isError || current.data === null}>
    <aside aria-label="脉络列表" className="trail-index">
      <header><h1>脉络</h1>
        <select value={scope} aria-label="按脉络状态筛选" onChange={e => setScope(e.target.value)}>
          <option value="">全部</option><option value="collect">对话</option><option value="plan">构思</option><option value="archive">已归档</option>
        </select>
      </header>
      <label><Icon name="search"/><input type="search" aria-label="搜索脉络" placeholder="搜索对话、来源、构思" value={query} ref={field} maxLength={6000} onChange={e => search(e.target.value)}/></label>
      <div className="trail-scroll">
        {current.data && !filtered.some(t => t.id === selected) && <button aria-current="true" onClick={() => select(current.data!)}>
          <strong>{current.data.title}</strong><small>{current.data.archived ? '已归档' : '当前脉络'}</small>
        </button>}
        {filtered.map(t => <button key={t.id} aria-current={selected === t.id} title={t.title} onClick={() => select(t)}>
          <strong>{t.title}</strong>
          <small>{t.archived ? '已归档' : t.purpose === 'plan' ? '构思' : '对话'}{t.branchCount > 0 && ' · '+t.branchCount+' 条分支'}
            <time dateTime={t.updatedAt}>{relativeTime(t.updatedAt)}</time>
          </small>
        </button>)}
        <DirectoryMore directory={directory}/>
        {!selected && directory.isSuccess && <p className="meta">{query ? '没有匹配的脉络。换一个词试试。' : '这里还没有脉络。'}</p>}
        {current.isError && <button onClick={() => void current.refetch()}>读取脉络失败，重试</button>}
        {current.data === null && <p role="alert">这段脉络已移除，请另选一段。</p>}
      </div>
    </aside>
    {!selected && !scope && !query && directory.isSuccess && <div className="trail-zero">
      <Icon name="records"/><h2>还没有脉络</h2>
      <p>聊过的话题、改变主意的地方和留下的构思，都会出现在这里。</p>
      <button className="btn" onClick={() => useUi.getState().setView({kind:'home'})}>开始对话</button>
    </div>}
    {current.isLoading && <div className="skeleton" aria-label="正在读取脉络"/>}
    {current.data && <Journey key={current.data.id} topic={current.data} back={() => {
      toggle(true);
      requestAnimationFrame(() => field.current?.focus());
    }}/>}
  </div>;
}

function Fork({topic,turn,close}:{topic:Topic;turn:TopicTurn;close:()=>void}) {
  const [name,write] = useState('');
  const [busy,wait] = useState(false);
  const [error,fail] = useState('');
  const pending = useTopicRuns(s => !!s.pending[topic.id]);
  const directory = useWorkspaceStatus();
  const dir = directory.data?.dataDir;
  async function create() {
    const branch = name.trim();
    if (busy || pending || !dir || !branch) return;
    const view = useUi.getState().view;
    wait(true);
    try {
      const changed = await develop(topic,dir,{name:branch,id:turn.id});
      if (view === useUi.getState().view) resume(changed,branch);
    } catch (e) { fail(errorText(e)); wait(false); }
  }
  return <Modal title="从这里分岔" onClose={() => { if (!busy) close(); }} initialFocus="input" width={480}>
    <form onSubmit={e => { e.preventDefault(); void create(); }}>
      <div className="modal-body trail-fork">
        <blockquote>{turn.message}</blockquote>
        <label>分支名称<input className="input" value={name} maxLength={80} placeholder="给这个可能性起个名字" onChange={e => { write(e.target.value); fail(''); }} disabled={busy}/></label>
        <p className="meta">新分支从这一轮接着聊，保留共享决定。原路后面的谈话、已排除内容和一次性摘录不会跟过来。原来的记录都还在。</p>
        {directory.isError && <button type="button" className="btn" onClick={() => void directory.refetch()}>无法读取工作区，重试</button>}
        {pending && <p role="status">等这一轮回复结束后就可以分岔。</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn" type="button" disabled={busy} onClick={close}>取消</button>
        <button className="btn btn-primary" disabled={!dir || busy || pending || !name.trim()}>{busy ? '保存中…' : '沿新分支继续'}</button>
      </div>
    </form>
  </Modal>;
}

function Source({source,topic,live}:{source:TopicSource;topic:Topic;live?:TopicSource|null}) {
  const [error,fail] = useState('');
  const unavailable = '来源已移除或不可用，保留当时的摘录。';
  const changed = live && (source.title !== live.title || !live.excerpt.includes(source.excerpt));
  function open() {
    fail('');
    if (source.kind !== 'topic') {
      void openMaterial(source,{kind:'trails',id:topic.id}).catch(e => fail(errorText(e)));
      return;
    }
    const view = useUi.getState().view;
    void api.topic(source.id).then(owner => {
      const item = owner.turns.find(t => t.id === source.item) ?? owner.ideas.find(i => i.id === source.item);
      if (!item || ('message' in item ? item.cleared || item.excluded : item.blocked || item.state === 'wrong')) return fail(unavailable);
      if (useUi.getState().view === view) resume(owner,item.branch,item.id,topic.id);
    }).catch(e => fail(e instanceof ApiError && e.code === 'NOT_FOUND' ? unavailable : errorText(e)));
  }
  return <div className="trail-source">
    <small>{source.attribution} · {source.title}</small>
    <Text text={source.excerpt}/>
    {live === null && <small>{unavailable}</small>}
    {changed && <small>来源内容有更新，上面保留的是当时的摘录。</small>}
    {live !== null && source.kind !== 'review' && <button onClick={open}>{source.kind === 'passage' ? '回到原文' : changed ? '查看新版来源' : '查看来源'}<Icon name="arrowUpRight"/></button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function Text({text}:{text:string}) {
  const [more,expand] = useState(false);
  const long = text.length > 200 || text.split('\n').length > 4;
  const short = long && !more;
  return <p className="trail-text">{short ? text.split('\n').slice(0,4).join('\n').slice(0,190)+'…' : text}
    {long && <button type="button" aria-expanded={more} onClick={() => expand(!more)}>{more ? '收起' : '展开全文'}</button>}
  </p>;
}

function Reference({item}:{item:StudioReference}) {
  const [open,show] = useState(false);
  return <div className="trail-ref">
    {item.image && <button onClick={() => show(true)} aria-label="放大参考图"><img alt="" src={item.image}/></button>}
    <div>
      {item.link && <div className="trail-link"><span>{item.link}</span><CopyButton text={item.link} label="复制链接"/></div>}
      {item.keep && <Text text={item.keep}/>}
      {item.avoid && <Text text={'避开 · '+item.avoid}/>}
    </div>
    {open && <Modal title="参考图" width={900} onClose={() => show(false)}>
      <div className="modal-body"><img src={item.image} className="trail-large" alt="参考图"/></div>
    </Modal>}
  </div>;
}

function Work({topic,idea,history,ideas}:{topic:Topic;idea:Idea;history?:Idea[];ideas:Map<string,Idea>}) {
  const origins = topic.ties.filter(t => t.accepted && t.from === idea.id && ideas.has(t.to));
  const old = history?.slice(0,-1);
  const available = !idea.branch || topic.branches.includes(idea.branch);
  const writable = available && (idea.state === 'decided' || idea.state === 'kept') && !idea.check;
  return <div className="trail-work">
    <small>{materialName(idea)} · {originName[idea.origin]} · {IDEA_STATES[idea.state]}{idea.check && ' · 需复核'}</small>
    <Text text={idea.body}/>
    {origins.map(t => {
      const src = ideas.get(t.to)!;
      return <button key={t.id} className="trail-origin" onClick={() => resume(topic,src.branch,src.id)}>
        <Icon name="reply"/>{IDEA_RELATIONS[t.type]} · {materialName(src)}　{src.body.slice(0,34)}
      </button>;
    })}
    {!!old?.length && <details><summary>此前的版本 · {old.length}</summary>
      {old.map((v,index) => <div key={index}><small>{IDEA_STATES[v.state]} · {v.branch || '主线'}</small><Text text={v.body}/></div>)}
    </details>}
    <div className="trail-links">
      {available && idea.state !== 'wrong' && idea.state !== 'parked' &&
        <button onClick={() => resume(topic,idea.branch,idea.id)}>查看画布</button>}
      {writable && topic.purpose === 'plan' && <button onClick={() => useUi.getState().setView({
        kind:'world',id:topic.id,direction:medium(idea.kind),branch:idea.branch,preview:true,
      })}>查看构思<Icon name="arrowUpRight"/></button>}
    </div>
  </div>;
}

function Media({asset,ideas,topic,assets,refs}:{asset:MediaAsset;ideas:Map<string,Idea>;topic:Topic;assets:MediaAsset[];refs:StudioReference[]}) {
  function open(item:MediaAsset) {
    useUi.getState().setView({kind:'media',id:topic.id,type:item.kind,branch:item.branch,assetId:item.id});
  }
  return <>
    <div className="trail-ref">
      {asset.kind === 'image' && <button aria-label="查看生成图" onClick={() => open(asset)}>
        <FrameThumb source={{frame:{assetId:asset.id},asset}}/>
      </button>}
      <div><small>{[asset.name,asset.model,asset.tool,asset.seconds && asset.seconds+' 秒'].filter(Boolean).join(' · ')}</small>
        <Text text={asset.prompt}/>
        <div className="trail-links">
          <button onClick={() => open(asset)}>查看{asset.kind === 'image' ? '图片' : '视频'}<Icon name="arrowUpRight"/></button>
          <CopyButton label="复制提示词" text={asset.prompt}/>
        </div>
      </div>
    </div>
    {asset.fromIdeas?.map(id => {
      const item = ideas.get(id);
      return item ? <button key={id} className="trail-origin" onClick={() => resume(topic,item.branch,id)}>
        <Icon name="reply"/>取材 · {materialName(item)}　{item.body.slice(0,34)}
      </button> : <small key={id}>原材料已移除或不可用</small>;
    })}
    {[asset.first,asset.last].map((frame,index) => {
      if (!frame) return null;
      const label = asset.kind === 'image' ? '参考图' : index ? '尾帧' : '首帧';
      const pic = 'assetId' in frame && assets.find(a => a.id === frame.assetId);
      const ref = 'referenceId' in frame && refs.find(r => r.id === frame.referenceId && r.revision === frame.revision);
      if (pic) return <button key={index} className="trail-origin" onClick={() => open(pic)}>
        <Icon name="reply"/>{label} · {pic.prompt.slice(0,40)}
      </button>;
      if (ref) return <details key={index}><summary>{label} · 参考板</summary><Reference item={ref}/></details>;
      return <small key={index}>{label}已更换或移除</small>;
    })}
  </>;
}

function eventTitle(row:Event) {
  if (row.kind === 'reference') return row.reference.link ? '参考链接' : '参考图';
  if (row.kind === 'media') return row.asset.kind === 'image' ? '生成图片' : '生成视频';
  if (row.kind === 'fork') return (row.developed ? '从新分支展开构思 · ' : '新分支 · ')+row.name;
  if (row.kind === 'develop') return '展开构思';
  if (row.kind === 'choice') return row.changes.every(c => c.before === c.after.state) ? '修订' : '取舍';
  if (row.kind === 'adopt') return '采纳 · '+materialName(row.ideas[0]!);
  const turn = row.turn;
  if (turn.correction) return '改口';
  if (turn.studioNote) return '构思笔记';
  if (turn.guide) return guideName[turn.guide]+'构思';
  if (turn.sources.some(s => s.kind === 'passage')) return '阅读随记';
  return turn.chat ? '对话' : '随记';
}

function EventRow({row,topic,children}:{row:Event;topic:Topic;children:ReactNode}) {
  const branch = 'turn' in row ? row.turn.branch : row.kind === 'media' ? row.asset.branch : '';
  const date = row.at ? new Date(row.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}) : '';
  const icon = row.kind === 'media' ? row.asset.kind === 'image' ? 'frames' : 'video' :
    row.kind === 'reference' ? 'bookmark' : row.kind === 'adopt' ? 'check' : row.kind === 'fork' ? 'arrowUpRight' :
    row.kind === 'develop' ? 'plan' : row.kind === 'choice' ? 'check' :
    row.turn.id === topic.turns[0]?.id ? 'spark' : row.turn.correction ? 'reply' : 'chat';
  return <li className="trail-event" data-kind={row.kind}>
    <span className="trail-node"><Icon name={icon}/></span>
    <header>
      <strong>{eventTitle(row)}</strong>
      {branch && <span>{branch}</span>}
      {row.kind === 'talk' && row.turn.id === topic.turns[0]?.id && <span>起点</span>}
      <time title={row.at && new Date(row.at).toLocaleString('zh-CN')} dateTime={row.at || undefined}>{date || '未记录时间'}</time>
    </header>
    {children}
  </li>;
}

function Journey({topic,back}:{topic:Topic;back:()=>void}) {
  const id = topic.id;
  const memory = useMemory().data;
  const [filter,change] = useState<typeof filters[number]>('全部');
  const [branch,follow] = useState<string>();
  const [fork,ask] = useState<TopicTurn>();
  const [limit,more] = useState(trailPage);
  const scroll = useRef<HTMLDivElement>(null);
  const refs = useQuery({queryKey:referenceKey(id),queryFn:()=>api.studioReferences(id),staleTime:0,gcTime:0});
  const assets = useQuery({queryKey:mediaKey(id),queryFn:()=>api.mediaAssets(id),staleTime:0,gcTime:0});
  const history = useMemo(() => revisions(topic),[topic]);
  const rows = useMemo(() => timeline(topic,branch,filter,refs.data ?? [],assets.data ?? []),[topic,branch,filter,refs.data,assets.data]);
  const visible = useMemo(() => trailWindow(rows,limit),[rows,limit]);
  const materials = useMemo(() => filter === '取材' ? [...visible.head,...visible.tail]
    .flatMap(row => row.kind === 'talk' ? row.turn.sources : []) : [],[filter,visible]);
  const sources = useQuery({
    queryKey:['topic-sources','trail',id,topic.revision,branch,materials.map(s => [s.kind,s.id,s.kind === 'topic' && s.item,s.stamp])],
    enabled:!!materials.length, staleTime:0, gcTime:0,
    queryFn:async () => {
      const resolved:(TopicSource|null)[] = [];
      for (let i=0;i<materials.length;i+=300) resolved.push(...await api.resolveTopicSources(materials.slice(i,i+300)));
      return resolved;
    },
  });
  const live = new Map(materials.map((item,i) => [item,sources.data?.[i]]));
  const turns = new Map(topic.turns.map(t => [t.id,t]));
  const ideas = new Map(visibleIdeas(topic).map(i => [i.id,i]));
  const branches = [...new Set([...topic.branches,...(topic.forks ?? []).map(f => f.name),...topic.turns.map(t => t.branch).filter(Boolean)])];
  const paused = branch && !topic.branches.includes(branch);
  const path = topic.forks?.find(f => f.name === branch);
  const anchor = path && turns.get(path.turnId);
  function select(next:typeof filter,road?:string) {
    change(next);
    follow(road);
    more(trailPage);
    scroll.current?.scrollTo({top:0});
  }
  function showAnchor(turn?:TopicTurn) {
    if (!turn || turn.cleared || turn.excluded) return <small>起点已排除或清理</small>;
    return <button className="trail-origin" onClick={() => resume(topic,turn.branch,turn.id)}>
      <Icon name="reply"/>从「{turn.branch || '主线'}」接续　{turn.message.slice(0,44)}
    </button>;
  }
  function body(row:Event) {
    if (row.kind === 'reference') return <Reference item={row.reference}/>;
    if (row.kind === 'media') return <Media topic={topic} asset={row.asset} ideas={ideas} assets={assets.data ?? []} refs={refs.data ?? []}/>;
    if (row.kind === 'choice') return row.changes.map(({before,beforeBody,after}) => {
      const start = turns.get(after.batch);
      const item = ideas.get(after.id);
      return <div key={after.id} className="trail-choice">
        <small>{after.branch && after.branch+' · '}{IDEA_STATES[before]}{before !== after.state && ' → ' + IDEA_STATES[after.state]}</small>
        {beforeBody && <div className="trail-before"><small>修改前</small><Text text={beforeBody}/></div>}
        {beforeBody && <small>修改后</small>}
        <Text text={after.body}/>
        {start && !start.studioNote ? <button onClick={() => resume(topic,start.branch,start.id)}>回到对话<Icon name="arrowUpRight"/></button>
          : item && !['parked','wrong'].includes(item.state) && <button onClick={() => resume(topic,item.branch,item.id)}>查看画布</button>}
      </div>;
    });
    if (row.kind === 'develop' || row.kind === 'fork') return <>
      {row.anchor && showAnchor(turns.get(row.anchor))}
      {row.kind === 'fork' && branch !== row.name &&
        <div className="trail-links"><button onClick={() => select('全部',row.name)}>沿这条分支查看<Icon name="right"/></button></div>}
    </>;
    const t = row.turn;
    if (t.cleared || t.excluded) return <small>{t.cleared ? '这一轮的关联内容已清理。' : '这一轮已设为后续不带。'}
      <button onClick={() => resume(topic,t.branch,t.id)}>回到对话</button></small>;
    const selection = row.ideas[0]?.adopted;
    const quote = selection && (row.ideas[0]?.origin === 'ai' ? t.answer : t.message)?.slice(selection.start,selection.end);
    const cards = row.ideas.filter(i => ideas.has(i.id) && (i.state !== 'proposed' || i.touched || i.check));
    return <>
      {row.kind === 'talk' && <>
        {t.origin && <OriginLine origin={t.origin}/>}
        {t.sources.map((s,k) => <Source key={k} source={s} topic={topic} live={live.get(s)}/>)}
        {row.previous && <details className="trail-before">
          <summary>{t.replyTo ? '当时引用的对话' : '改口前一轮'}</summary>
          <small>我 · {row.previous.branch || '主线'}</small>
          <Text text={row.previous.message}/>
          {row.previous.answer && <><small>{row.previous.personaName || 'AI'}</small><Text text={row.previous.answer}/></>}
        </details>}
        {!cards.some(i => i.origin === 'author' && i.body === t.message) && <Text text={t.message}/>}
        {t.answer && <details className="trail-answer">
          <summary><b>{t.personaName || 'AI'}</b><span>{t.answer.slice(0,100)}</span></summary>
          <p className="trail-text">{t.answer}</p>
        </details>}
        {t.news && <NewsSources news={t.news} topicId={id} turnId={t.id}/>}
        {!!t.recalled?.length && <RecalledSources refs={t.recalled} memory={memory} topicId={id} turnId={t.id} trail/>}
      </>}
      {quote && <details><summary>采纳的原句</summary><Text text={quote}/></details>}
      {cards.map(idea => <Work key={idea.id} topic={topic} ideas={ideas} idea={idea} history={history.get(idea.id)}/>)}
      {!t.studioNote && <div className="trail-links">
        <button onClick={() => resume(topic,t.branch,t.id)}>回到对话</button>
        {row.kind === 'talk' && <button onClick={() => ask(t)}>从这里分岔</button>}
      </div>}
    </>;
  }
  function renderRow(row:Event) {
    return <EventRow key={row.key} row={row} topic={topic}>{body(row)}</EventRow>;
  }
  return <section className="trail-journey" aria-label="脉络时间线">
    <header>
      <button type="button" className="trail-back" onClick={back} aria-label="返回脉络列表"><Icon name="left"/></button>
      <h2 id="trail-title" tabIndex={-1} title={topic.title}>{topic.title}</h2>
      {!paused && <button type="button" onClick={() => resume(topic,branch)}>继续聊<Icon name="arrowUpRight"/></button>}
    </header>
    <div className="trail-controls">
      <div role="group" aria-label="脉络内容">{filters.map(k =>
        <button type="button" key={k} aria-pressed={filter === k} onClick={() => select(k,branch)}>{k}</button>)}</div>
      {!!branches.length && <select aria-label="分支路径" value={branch === undefined ? '' : '/'+branch}
        onChange={e => select(filter,e.target.value ? e.target.value.slice(1) : undefined)}>
        <option value="">全部路径</option><option value="/">主线</option>
        {branches.map(name => <option key={name} value={'/'+name}>{name}{!topic.branches.includes(name) && '（已收起）'}</option>)}
      </select>}
    </div>
    <div className="trail-scroll" ref={scroll}>
      {anchor && <div className="trail-ancestor">{showAnchor(anchor)}</div>}
      {refs.isError && <button className="btn" onClick={() => void refs.refetch()}>读取参考失败，重试</button>}
      {assets.isError && <button className="btn" onClick={() => void assets.refetch()}>读取影像失败，重试</button>}
      {sources.isLoading && <small role="status">正在核对来源…</small>}
      {sources.isError && <button className="btn" onClick={() => void sources.refetch()}>未能核对来源，重试</button>}
      {!rows.length && <p className="meta">{assets.isPending || refs.isPending ? '正在读取…' : ({
        '全部':'这条路径还没有记录。','转折':'改口、分岔、搁置和决定会留在这里。','取材':'摘录、新闻和参考板里的资料会留在这里。','产出':'采纳的想法、构思笔记和生成的影像会留在这里。',
      })[filter]}</p>}
      <ol>
        {visible.head.map(renderRow)}
        {rows.length > trailPage && <li className="trail-gap">
          <button type="button" onClick={() => more(visible.gap ? limit + trailPage : trailPage)}>
            {visible.gap ? '中间折叠了 ' + visible.gap + ' 条 · 展开' + (visible.gap > trailPage ? '最近的 ' + trailPage + ' 条' : '') : '收起中间记录'}
          </button>
        </li>}
        {visible.tail.map(renderRow)}
      </ol>
    </div>
    {fork && <Fork topic={topic} turn={fork} close={() => ask(undefined)}/>}
  </section>;
}
