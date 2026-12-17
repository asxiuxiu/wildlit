import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TOPIC_MODES, type Material, type ModelRef, type Topic, type TopicAction, type TopicSource, type TopicStart, type TopicTurn } from '@inkframe/shared';
import { MaterialPicker } from '../collection/Materials';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { errorText } from '../graph/edit';
import { citation, readLocal, reminder, saveMemory, sourceKey, storeLocal, useMemory } from './topics';

interface Props {
  id: string; base: string; planId: string | undefined; topic: Topic | undefined; topics: Topic[]; purpose: Topic['purpose'];
  branch: string; focus: string; target: string; busy: string; message: string; unsaved: boolean; cycle: number;
  model: ModelRef | null | undefined; sources: TopicSource[]; attach: (items: TopicSource[]) => void; write: (value:string) => void;
  send: (input: TopicStart | TopicTurn, task?: 'reply' | 'organize') => Promise<void>; stop: () => void;
  edit: (action: TopicAction) => Promise<boolean>; inspect: (id: string) => void;
}

export function Talk(props: Props) {
  const { topic, topics, purpose, id, model, planId, branch, focus, busy, message, write, unsaved, sources, attach, send, stop, edit, base } = props;
  const [mode, setMode] = useState<TopicStart['mode']>('follow');
  const [only, limit] = useState(false);
  const [from, start] = useState('');
  const [exclude, omit] = useState<string[]>([]);
  const [organize, arrange] = useState(true);
  const [preview, expand] = useState(false);
  const [picking, pick] = useState<'materials'|'topics'>();
  const [q, search] = useState('');
  const [clip, mark] = useState<{ turn: TopicTurn; body: string; speaker: 'ai'|'author' }>();
  const [hidden, hide] = useState('');
  const [previous, remember] = useState<number>();
  const scroll = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const memory = useMemory().data;
  const plan = purpose === 'plan';
  const paused = topic?.paused || mode === 'listen' || mode === 'quiet';
  const turns = topic?.turns.filter(turn => turn.branch === branch || (!branch && !turn.branch)) ?? [];
  const scrollKey = base + ':scroll:' + branch;
  const last = turns.at(-1);
  const clue = !paused && reminder(topics,memory,message || last?.message || '',topic);
  const active = topic?.turns.filter(t => !t.excluded && t.branch === branch && !t.sources.length && (!t.chat || t.answer)) ?? [];
  const [turnId, nextTurn] = useState(() => crypto.randomUUID());
  const input: TopicStart = { id, purpose, revision:topic?.revision ?? 0, turnId, message, branch, mode, chat:true,
    sources, only, organize:!!(!paused && organize), exclude, ...(focus ? { focus } : {}), ...(from ? { from } : {}), ...(planId ? { planId } : {}) };
  const range = useQuery({ queryKey:['topic-preview',id,input.revision,branch,focus,from,only,exclude,sources.map(sourceKey),preview ? message : ''],
    enabled:preview && !!message.trim(), gcTime:0, retry:false, queryFn:() => api.previewTurn(input) });
  useEffect(() => {
    nextTurn(crypto.randomUUID()); setMode('follow'); limit(false); start(''); omit([]); expand(false);
  },[props.cycle]);
  useLayoutEffect(() => {
    const box = scroll.current;
    if (box) box.scrollTop = readLocal(scrollKey) ? Number(readLocal(scrollKey)) : box.scrollHeight;
  },[scrollKey]);
  useLayoutEffect(() => {
    const box = scroll.current;
    if (!box || !props.target) return;
    const target = document.getElementById('turn-' + props.target);
    if (target) { remember(box.scrollTop); target.focus(); target.scrollIntoView({ block:'center' }); }
  },[props.target,branch]);
  useLayoutEffect(() => {
    const box = scroll.current;
    if (box && busy && (!last?.answer || box.scrollHeight - box.scrollTop - box.clientHeight < 360)) box.scrollTop = box.scrollHeight;
  },[last?.id,last?.answer,busy]);
  const ok = !!message.trim() && !busy && sources.length <= 5;
  const selected = (turn: TopicTurn, speaker: 'author'|'ai') => {
    const body = speaker === 'ai' ? turn.answer! : turn.message;
    const part = window.getSelection()?.toString().trim();
    mark({ turn, speaker, body:part && body.includes(part) ? part : body.slice(0,6000) });
  };
  function add(item: TopicSource) {
    if (sources.length < 5 && !sources.some(s => sourceKey(item) === sourceKey(s))) attach([...sources,item]);
  }
  return <>
    <div ref={scroll} className={'studio-dialogue' + (!turns.length ? ' is-empty' : '')} onScroll={e => storeLocal(scrollKey,String(e.currentTarget.scrollTop))}>
      {!turns.length && <div className="studio-welcome">
        <div className="studio-kicker">{branch || (plan ? '构思' : '积累')}</div>
        <h2>{branch ? '这一种可能，让你想到什么？' : plan ? '故事里，哪一幕先出现了？' : '今天有什么细节让你停了一下？'}</h2>
        <p>{plan ? '从一句话开始。可以同时保留几种解释，只有你能定下来。' : '一段见闻、一句对白、一个还没想清楚的问题，都可以留在这里。'}</p>
      </div>}
      {previous !== undefined && <button className="btn btn-sm studio-return" onClick={() => { if (scroll.current) scroll.current.scrollTop = previous; remember(undefined); }}>回到刚才的位置</button>}
      {turns.map(turn => {
        const position = topic!.turns.indexOf(turn)+1;
        const cards = topic!.ideas.filter(i => i.batch === turn.id);
        return <article className="studio-turn" key={turn.id} id={'turn-' + turn.id} tabIndex={-1} data-testid="studio-turn">
          <div className="ink-search"><b>我 <small className="meta">第 {position} 轮 · {new Date(turn.at).toLocaleString()}</small></b>
            <button className="btn-text" onClick={() => selected(turn,'author')}>留下原话</button></div>
          <p>{turn.message}</p>
          {turn.sources.map(item => <details key={sourceKey(item)}><summary>{item.attribution} · {item.title}</summary><blockquote>{item.excerpt}</blockquote></details>)}
          {turn.cleared && <small>关联摘录与派生内容已清理</small>}
          {turn.answer && <div className="studio-answer">
            <div className="ink-search"><b>墨团 <small className="meta">AI · {turn.model} · {TOPIC_MODES[turn.mode]}</small></b>
              <button className="btn-text" onClick={() => selected(turn,'ai')}>留一句</button></div>
            <p>{turn.answer}</p>
            {(/《.+》/.test(turn.answer) || turn.mode === 'reading' || turn.mode === 'books') && <small className="meta">库外联想 · 未核对原文</small>}
          </div>}
          <div className="ink-actions meta">
            {turn.sources.length > 0 && <span>含一次性摘录，后续整轮不发送</span>}
            {!turn.chat && <span>已记下 · 未调用模型</span>}
            {turn.correction && <span>更正</span>}
            {!busy && turn.chat && !turn.cleared && !turn.excluded && (!turn.answer || !turn.done) && <button className="btn-text"
              disabled={!model || (!!turn.answer && topic!.paused)} onClick={() => void send(turn,turn.answer ? 'organize' : 'reply')}>{turn.answer ? '只重试整理' : '重试回复'}</button>}
            {turn.done && turn.organize && cards.some(c => !c.touched) && <button className="btn-text" disabled={!!busy} onClick={() => void edit({ op:'undo',id:turn.id })}>撤销本轮整理</button>}
            {!turn.cleared && <button className="btn-text" disabled={!!busy} onClick={() => void edit({ op:'exclude',id:turn.id,value:!turn.excluded })}>{turn.excluded ? '已排除 · 恢复使用' : '后续不带这轮'}</button>}
          </div>
        </article>;
      })}
    </div>
    <div className={'studio-composer' + (!turns.length ? ' is-empty' : '')}>
      {clue && clue.idea.id !== hidden && memory && <div className="source-piece">
        <small>本机联想 · {clue.reason}</small><p>{clue.idea.body}</p>
        <div className="ink-actions">
          <button className="btn-text" onClick={() => add(citation(clue.topic,clue.idea))}>仅本轮带入</button>
          <button className="btn-text" onClick={() => hide(clue.idea.id)}>这次略过</button>
          <button className="btn-text" onClick={() => void saveMemory({ ...memory, hidden:[...memory.hidden,clue.idea.id] })}>不相关，不再提示</button>
        </div>
      </div>}
      <div className="studio-box">
        {sources.length > 0 && <div className="ink-actions studio-chips">{sources.map(item => <button key={sourceKey(item)} className="quick-chip" title={item.excerpt} disabled={!!busy}
          onClick={() => attach(sources.filter(s => s !== item))}>{item.title} ×</button>)}</div>}
        <textarea id="studio-input" ref={composer} rows={3} aria-label="写下想法" placeholder={turns.length ? '接着说，或换个角度…' : '写下刚才想到的事…'}
          maxLength={6000} value={message} readOnly={!!busy} onChange={e => write(e.target.value)}
          onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && model && ok) { e.preventDefault(); void send(input); } }} />
        <div className="ink-search">
          <div className="ink-actions">
            <select className="select" aria-label="交流方式" disabled={!!busy} value={mode} onChange={e => setMode(e.target.value as TopicStart['mode'])}>
              {Object.entries(TOPIC_MODES).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button className="btn-text" disabled={!!busy || sources.length >= 5} onClick={() => pick('topics')}>找旧话</button>
            <button className="btn-text" disabled={!!busy || sources.length >= 5} onClick={() => pick('materials')}>找材料</button>
          </div>
          {busy ? <div className="ink-actions"><span role="status">{busy}…</span><button className="btn" onClick={stop}>停止</button></div> :
            <div className="ink-actions"><button className="btn" disabled={!ok} onClick={() => void send({ ...input,chat:false })}>只记下</button>
            <button className="btn btn-primary" title="Ctrl + Enter" disabled={!model || !ok} onClick={() => void send(input)}>发送</button></div>}
        </div>
      </div>
      <div className="ink-search studio-footer">
        <button className="btn-text" disabled={!!busy} aria-expanded={preview} onClick={() => expand(!preview)}>本轮范围 · {model?.modelId ?? '未选模型'} · {only ? '仅本轮' : '本话题'} · 摘录 {sources.length}</button>
        {topic?.paused ? <button className="btn-text" onClick={() => void edit({ op:'settings',paused:false })}>只聊聊 · 恢复整理</button> :
          <label className="choice"><input type="checkbox" checked={organize && !paused} disabled={!!busy || paused} onChange={e => arrange(e.target.checked)} />自动整理</label>}
      </div>
      {!model && <p className="meta">可以离线记下。要开始讨论，请在设置中选择默认模型。</p>}
      {message && <p className={unsaved ? 'field-error' : 'meta'}>{unsaved ? '本机暂存失败，离开前请复制文字。' : '本机草稿 · ' + message.length + ' 字'}</p>}
    </div>
    {preview && <Modal title="本轮发送范围" width={650} onClose={() => expand(false)}>
      <div className="modal-body ink-flow">
        <p>{model?.modelId ?? '未选模型'} · {TOPIC_MODES[mode]} · {input.organize ? '回复后会把同一范围和回复交给同一模型整理' : '不整理'}</p>
        <label className="choice"><input type="checkbox" checked={only} onChange={e => limit(e.target.checked)} />仅本轮，不使用历史和画布</label>
        {!only && <select className="select" aria-label="历史起点" value={from} onChange={e => start(e.target.value)}>
          <option value="">自动选择更正和近期上下文</option>{active.map(t => <option value={t.id} key={t.id}>从「{t.message.slice(0,28)}」开始</option>)}</select>}
        {range.isError && <p role="alert">{errorText(range.error)}</p>}
        {!message.trim() && <p>先写下想法，即可核对实际发送内容。</p>}
        {range.data && <>
          <p>实际附带 {range.data.history.length} 轮 · 省略 {(topic?.turns.length ?? 0) - range.data.history.length} 轮 · {JSON.stringify(range.data).length} 字符（含结构）</p>
          {range.data.history.map(t => <article className="source-piece" key={t.id}><b>我</b><p>{t.message}</p>{t.answer && <p>AI · {t.answer}</p>}<button className="btn-text" onClick={() => omit([...exclude,t.id])}>移除此轮</button></article>)}
          {range.data.board.map(i => <article className="source-piece" key={i.id}>{i.body}<button className="btn-text" onClick={() => omit([...exclude,i.id])}>移除此项</button></article>)}
          <p>本轮 · {range.data.message}</p></>}
        {sources.map(s => <article key={sourceKey(s)} className="source-piece">{s.attribution} · {s.title}<p>{s.excerpt}</p><button className="btn-text" onClick={() => attach(sources.filter(v => v !== s))}>移除摘录</button></article>)}
        {!!exclude.length && <button className="btn-text" onClick={() => omit([])}>重置本轮排除</button>}
        <button className="btn" onClick={() => expand(false)}>回到输入</button>
      </div>
    </Modal>}
    {picking === 'materials' && <MaterialPicker current={sources.filter((s): s is Material => s.kind !== 'topic')} onClose={() => pick(undefined)} onPick={items => { attach([...sources,...items].slice(0,5)); pick(undefined); }} />}
    {picking === 'topics' && <Modal title="在本机找旧话" onClose={() => pick(undefined)} initialFocus="input">
      <div className="modal-body ink-flow">
        <input className="input" type="search" aria-label="搜索旧话" placeholder="一个细节、一句原话或作品名" value={q} onChange={e => search(e.target.value)} />
        <p className="meta">只把选中的摘录附在这一轮。不会默认发送原话题。</p>
        {topics.filter(t => t.id !== id).flatMap(t => [...t.turns.filter(r => !r.cleared),...t.ideas.filter(i => i.state === 'kept' || i.state === 'decided')].map(item => citation(t,item)))
          .filter(s => (s.title+s.excerpt).includes(q)).map(s => <button className="ink-tile" key={sourceKey(s)} onClick={() => { add(s); pick(undefined); }}><b>{s.title} · {s.attribution}</b><span>{s.excerpt}</span></button>)}
      </div>
    </Modal>}
    {clip && <Modal title="留下所选原句" onClose={() => mark(undefined)} initialFocus="textarea">
      <div className="modal-body ink-flow">
        <textarea className="textarea" rows={5} value={clip.body} onChange={e => mark({ ...clip,body:e.target.value })} />
        <p className="meta">可以截取连续的一段，保留{clip.speaker === 'ai' ? ' AI ' : '你'}的原话及轮次。</p>
        <button className="btn btn-primary" disabled={!clip.body.trim() || !(clip.speaker === 'author' ? clip.turn.message : clip.turn.answer)?.includes(clip.body)}
          onClick={() => void edit({ op:'quote',id:clip.turn.id,body:clip.body,speaker:clip.speaker }).then(ok => { if (ok) mark(undefined); })}>留下</button>
      </div>
    </Modal>}
  </>;
}
