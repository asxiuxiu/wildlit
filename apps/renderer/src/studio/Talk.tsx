import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Material, Topic, TopicAction, TopicSource, TopicStart, TopicTurn } from '@inkframe/shared';
import { TopicModel, type TopicModelState } from './TopicModel';
import { TopicPersona, type TopicPersonaState } from './TopicPersona';
import { OriginLine, OriginPicker } from './Origin';
import { TopicOriginSchema, type TopicOrigin } from '@inkframe/shared';
import { GuideControl, Fork, approaches } from './Guide';
import { KeepReply } from './KeepReply';
import type { Guide } from '../store';
import { requestedGuide, pathTurns, BRIEF_GUIDANCE, PERSONA_EXAMPLE } from '@inkframe/shared';
import { Associations } from './Associations';
import { NewsInput, NewsMenu, newsNotice, NewsSources, RetryReply } from './TopicNews';
import { Transcript } from './Transcript';
import { RecalledSources, RecallPreview, RecallSettings } from './Recall';
import { sameRecipient, unverifiedRecallTurns } from '@inkframe/shared';
import { RecipientLine } from './RecallTarget';
import { Icon } from '../workbench/Icon';
import { CopyButton, isChatSubmit, SendButton } from '../components/DiscussionControls';
import { MaterialPicker } from '../collection/Materials';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { errorText } from '../graph/edit';
import { useUi } from '../store';
import { citation, readLocal, saveMemory, sourceKey, storeLocal, useMemory, useReminder, useTopicExcerpts } from './topics';
import { DirectoryMore } from './DirectoryMore';
import '../styles/talk.css';

const newsMiss = { empty:'未找到相关报道', offline:'暂时连不上新闻搜索', unreadable:'没能读到报道正文' };

interface Props {
  previousDraft:boolean;
  guide?: Guide; switchGuide:(next?:Guide)=>Promise<void>; fork:(turnId:string,name:string)=>Promise<void>;
  personas: TopicPersonaState;
  autoNews: boolean; changeAutoNews: (value: boolean) => void;
  running: boolean;
  id: string; base: string; planId: string | undefined; topic: Topic | undefined; purpose: Topic['purpose'];
  branch: string; focus: string; target: string; busy: string; message: string; replyTo: string; unsaved: boolean; cycle: number;
  models: TopicModelState; sources: TopicSource[]; attach: (items: TopicSource[]) => void; write: (value:string, targetId?:string) => void;
  send: (input: TopicStart | TopicTurn, task?: 'reply' | 'organize', newsQuery?: string) => Promise<void>; stop: () => void;
  edit: (action: TopicAction) => Promise<boolean>; inspect: (id: string) => void;
}

export function Talk(props: Props) {
  const { topic, purpose, id, models, planId, branch, focus, busy, message, write, unsaved, sources, attach, send, stop, edit, base } = props;
  const model = models.current?.ref;
  const { replyTo,personas,autoNews,changeAutoNews } = props;
  const canReply = !!model && !!personas.current;
  const positions = useMemo(() => new Map(topic?.turns.map((t,i) => [t.id,i + 1])),[topic?.turns]);
  const undoable = useMemo(() => new Set(topic?.ideas.filter(i => !i.touched).map(i => i.batch)),[topic?.ideas]);
  const replyIndex = positions.get(replyTo);
  const [onlyOverride, limit] = useState<boolean>();
  const brief = message.includes(BRIEF_GUIDANCE);
  const only = onlyOverride ?? (brief && !replyTo);
  useEffect(() => { if (brief) limit(undefined); },[brief]);
  const [from, start] = useState('');
  const [exclude, omit] = useState<string[]>([]);
  const [organize, arrange] = useState(() => {
    const preference = readLocal(base + ':organize');
    return preference === 'yes';
  });
  useEffect(() => {
    if (topic) storeLocal(base + ':organize',organize ? 'yes' : 'no');
  },[base,organize,topic]);
  const [preview, expand] = useState(false);
  const [recallSettings, manageRecall] = useState(false);
  const skipKey = base + ':skip-recall:' + branch;
  const [skipped, skip] = useState(() => readLocal(skipKey) === 'yes');
  function skipRecall(value:boolean) {
    skip(value);
    if (!storeLocal(skipKey,value ? 'yes' : '')) {
      useUi.getState().showToast({ message:'本轮选择未能暂存，离开后请重新核对回想范围。' });
    }
  }
  const [picking, pick] = useState<'materials'|'topics'>();
  const [q, search] = useState('');
  const [clip, mark] = useState<{ turn: TopicTurn; body: string; speaker: 'ai'|'author' }>();
  const [keep, setKeep] = useState<typeof clip>();
  const [fork, setFork] = useState('');
  const menu = useRef<HTMLDivElement>(null);
  const [hidden, hide] = useState('');
  const [sending, setSending] = useState<TopicStart | TopicTurn>();
  const composer = useRef<HTMLTextAreaElement>(null);
  const keywords = useRef<HTMLInputElement>(null);
  const originKey = base+':origin:'+branch;
  const [origin,setOrigin] = useState<TopicOrigin>();
  const [editingOrigin,editOrigin] = useState(false);
  useLayoutEffect(()=>{
    const draft=readLocal(originKey);
    try { setOrigin(draft ? TopicOriginSchema.parse(JSON.parse(draft)) : undefined); }
    catch { setOrigin(undefined); }
  },[originKey,props.cycle]);
  function updateOrigin(value?:TopicOrigin) {
    setOrigin(value);
    if (!storeLocal(originKey,value ? JSON.stringify(value) : '')) {
      useUi.getState().showToast({message:'出处暂存失败。离开前请先保存这一轮。'});
    }
  }
  const newsKey = base + ':news:' + branch;
  const [newsQuery, setNewsQuery] = useState(() => readLocal(newsKey) || undefined);
  const searching = newsQuery !== undefined;
  function changeNews(value?: string) {
    setNewsQuery(value);
    storeLocal(newsKey,value ?? '');
  }
  function cancelNews() {
    changeNews();
    focusInput();
  }
  function prepareNews(suggestion = '') {
    changeNews(newsQuery || suggestion);
    requestAnimationFrame(() => keywords.current?.focus());
  }
  const memory = useMemory().data;
  const plan = purpose === 'plan';
  const paused = topic?.paused;
  const hasRecall = !plan && !!memory?.recall?.length;
  const count = useQuery({queryKey:['topics','count',id], enabled:hasRecall, staleTime:0, gcTime:0,
    queryFn:() => api.topicRecallCount(id)});
  const recallCount = hasRecall ? count.data ?? 0 : 0;
  const recallReason = searching || autoNews ? '查新闻时暂停回想。' :
    recallCount && !sameRecipient(memory?.recipient,models.current?.recipient) ? '当前接收方尚未获准。可在「管理授权」中确认，本轮仍可直接聊天。' :
    paused || props.guide || branch || topic?.archived ? '仅在普通随聊时回想。' :
    sources.length || replyTo || only || from || focus || exclude.length ? '本轮已限定材料或对话范围，暂停回想。' : '';
  const recall = recallCount > 0 && !skipped && !recallReason;
  const turns = topic ? pathTurns(topic,branch).filter(t=>!t.studioNote) : [];
  const scrollKey = base + ':scroll:' + branch;
  const last = turns.at(-1);
  const saving = sending && 'turnId' in sending && last?.id !== sending.turnId;
  const running = props.running;
  const clue = useReminder(memory,message || last?.message || '',topic);
  const active = turns.filter(t => !t.excluded && !t.cleared && !t.sources.length && (!t.chat || t.answer || t.waiting));
  const [turnId, nextTurn] = useState(() => crypto.randomUUID());
  const input: TopicStart = { id, purpose, guide:props.guide, origin, revision:topic?.revision ?? 0, turnId, message, branch, mode:'follow', chat:true, ...(replyTo ? { replyTo } : {}),
    sources, only, organize:!!(!paused && organize), exclude, ...(focus ? { focus } : {}), ...(from ? { from } : {}), ...(planId ? { planId } : {}), ...(recall ? { recall:true } : {}) };
  const range = useQuery({ queryKey:['topic-preview',id,props.guide,input.revision,branch,focus,replyTo,from,only,input.organize,exclude,sources.map(sourceKey),preview ? message : '',
    turnId,models.current?.recipient,memory?.revision,recall ? count.dataUpdatedAt : null],
    enabled:preview && !!message.trim(), gcTime:0, retry:false, queryFn:() => api.previewTurn({...input,previewModel:model}),
    refetchInterval:q => preview && q.state.data?.indexing ? 800 : false });
  const seen = useRef<{id:string;message:string;scope?:string}|undefined>(undefined);
  useLayoutEffect(() => {
    if (preview && message.trim()) seen.current = {id:turnId,message,scope:range.data?.recallScope};
  },[preview,turnId,message,range.data]);
  useEffect(() => {
    nextTurn(crypto.randomUUID()); limit(undefined); start(''); omit([]); expand(false);
    setNewsQuery(readLocal(newsKey) || undefined);
    skip(readLocal(skipKey) === 'yes');
  },[props.cycle]);
  useLayoutEffect(() => {
    if (!last) focusInput();
  },[branch]);
  function focusInput() {
    const field = composer.current;
    if (!field) return;
    field.focus({ preventScroll:true });
    field.setSelectionRange(field.value.length,field.value.length);
  }
  const ok = !!message.trim() && !busy && !sending && sources.length <= 5;
  const canSend = canReply && ok && (!searching || !!newsQuery.trim());
  async function submit(item: TopicStart | TopicTurn, task?: 'reply' | 'organize', retryNews?: string) {
    if (busy || sending) return;
    if ('turnId' in item && item.recall && seen.current?.id === item.turnId && seen.current.message === item.message) {
      item = {...item,recall:!!seen.current.scope,recallScope:seen.current.scope};
    }
    setSending(item);
    if ('turnId' in item) composer.current?.focus({ preventScroll:true });
    try { await send(item,task,'turnId' in item ? (item.chat ? newsQuery?.trim() : undefined) : retryNews); }
    finally { setSending(undefined); }
  }
  const selected = (turn: TopicTurn, speaker: 'author'|'ai', save=mark) => {
    const body = speaker === 'ai' ? turn.answer! : turn.message;
    const part = window.getSelection()?.toString().trim();
    save({ turn, speaker, body:part && body.includes(part) ? part : body.slice(0,6000) });
  };
  function add(item: TopicSource) {
    if (sources.length < 5 && !sources.some(s => sourceKey(item) === sourceKey(s))) attach([...sources,item]);
  }
  const old = useTopicExcerpts({kind:'citation',current:id,query:q},picking === 'topics');
  const oldMessages = old.items.map(item => citation(item.topic,item))
    .filter(s => !sources.some(source => sourceKey(source) === sourceKey(s)));
  const scopeLabel = '本轮范围 · ' + (only ? '仅本轮' : from || exclude.length ? '自定义' : '本话题') + (sources.length ? ' · 摘录 ' + sources.length : '') +
    (recall ? ' · 允许跨话题回想' : '');
  const uncertain = useMemo(() => unverifiedRecallTurns(topic?.turns ?? []), [topic]);
  const blocked = (turn: TopicTurn) => turn.recalled?.length || turn.recallDependencies?.length || uncertain.has(turn.id)
    ? '回复可能含有其他话题的旧话，不能指定引用。可直接在输入框继续聊。'
    : only || exclude.includes(turn.id) ? '本轮范围已排除这条回复，可在「本轮范围」调整。'
    : replyTo && replyTo !== turn.id ? '请先移除输入框中已选的回复。' : '';
  const replyBlocked = (turn: TopicTurn) => turn.sources.length ? '含一次性摘录，这轮回复不能再次发送。'
    : turn.excluded ? '这轮已排除，恢复使用后才能回复。' : blocked(turn);
  return <>
    <div className={'studio-chat' + (!last ? ' is-empty' : '')}>
      {!last ? <div className="studio-welcome">
        <h2>{branch ? '这一种可能，让你想到什么？' : plan ? '你脑海里，最先出现了什么？' : '今天想聊点什么？'}</h2>
      </div> : <Transcript key={scrollKey} scrollKey={scrollKey} last={last} target={props.target}
        question={(turnId, body) => {
          const turn = turns.find(t => t.id === turnId);
          const draft = '「' + body + '」\n' + message;
          const reason = busy || (turn ? replyBlocked(turn) : '原回复不可用') ||
            (draft.length > 6000 ? '加入后会超过 6000 字，请缩短选区或草稿。' : '');
          return { reason, prepare: () => {
            write(draft, turnId);
            requestAnimationFrame(focusInput);
          } };
        }}
        keep={(turnId,speaker,body) => {
          const turn = turns.find(t => t.id === turnId);
          if (turn) mark({ turn, speaker, body });
        }}>
        {turns.map(turn => {
          const position = positions.get(turn.id);
          const linked = turn.replyTo && positions.get(turn.replyTo);
          const reason = replyBlocked(turn);
          const available = !turn.cleared && !turn.excluded;
          const allowed = (plan || requestedGuide(turn)) && available && !turn.sources.length && !topic?.ideas.some(i=>i.blocked && i.turns.includes(turn.id));
          const branchAction = available && <button className="fork-turn" disabled={!!busy} title="从这里分岔" aria-label="从这里分岔" onClick={()=>setFork(turn.id)}><Icon name="trail"/></button>;
          const retry = !busy && turn.chat && !turn.waiting && !turn.cleared && !turn.excluded && (!turn.answer || !turn.done);
          const undo = turn.done && turn.organize && undoable.has(turn.id);
          const passage = !turn.chat && !turn.excluded && turn.sources.length === 1 && turn.sources[0]?.kind === 'passage' ? turn.sources[0] : undefined;
          return <article className="studio-turn" key={turn.id} id={'turn-' + turn.id} data-turn={turn.id} aria-label={'第 ' + position + ' 轮'} tabIndex={-1} data-testid="studio-turn">
            <div className="studio-author" role="group" aria-label="我">
              <div className="studio-bubble">
                {linked && <button className="studio-link" onClick={() => props.inspect(turn.replyTo!)}>
                  <Icon name="reply" />接着第 {linked} 轮回复
                </button>}
                {turn.origin && <OriginLine origin={turn.origin}/>}
                <p data-speaker="author">{turn.message}</p>
                {turn.sources.map(item => <details key={sourceKey(item)}><summary>{item.attribution} · {item.title}</summary><blockquote>{item.excerpt}</blockquote></details>)}
              </div>
              <div className="studio-author-tools studio-message-tools">
                {turn.cleared ? <span>关联摘录与派生内容已清理</span> : <>
                  {turn.sources.length > 0 && <span>含一次性摘录，后续整轮不发送</span>}
                  {passage && <button disabled={!!busy || sources.length >= 5 || !!replyTo || message.length + turn.message.length + (message ? 1 : 0) > 6000 ||
                    sources.some(item => sourceKey(item) === sourceKey(passage))}
                    title="将这一段原文和你的念头加入草稿，确认后再发送"
                    onClick={() => {
                      add(passage);
                      write([message,turn.message].filter(Boolean).join('\n'));
                      requestAnimationFrame(focusInput);
                    }}>带上原文和念头</button>}
                  {!turn.chat && <span>已记下 · 未调用模型</span>}
                  {turn.waiting && <span role="status" title="本轮已结束，可以接着说">{turn.personaName ?? '墨团'}已读</span>}
                  {turn.correction && <span>更正</span>}
                  <button className={turn.excluded ? '' : 'studio-hover-action'} disabled={!!busy}
                    onClick={() => void edit({ op:'exclude',id:turn.id,value:!turn.excluded })}>{turn.excluded ? '已排除 · 恢复使用' : '后续不带这轮'}</button>
                </>}
                <time className="studio-hover-action" dateTime={turn.at} title={new Date(turn.at).toLocaleString()}>
                  {new Date(turn.at).toLocaleTimeString([], { hour:'2-digit',minute:'2-digit' })}
                </time>
                <button className="studio-hover-action" aria-label="留下原话" title="留下原话" onClick={() => selected(turn,'author')}><Icon name="bookmark" /></button>
                {!turn.answer && branchAction}
                {allowed && <button aria-label="原话留到构思稿" title="原话留到构思稿" disabled={!!busy} onClick={()=>selected(turn,'author',setKeep)}><Icon name="note"/></button>}
                <CopyButton text={turn.message} label="复制原话" />
              </div>
            </div>
            {turn.answer && <div className="studio-answer">
              <b>{turn.personaName ?? '墨团'} <small title={turn.model}>AI</small></b>
              <p data-speaker="ai">{turn.answer}</p>
              {!!turn.recalled?.length && !turn.cleared && !turn.excluded &&
                <RecalledSources refs={turn.recalled} memory={memory} topicId={id} turnId={turn.id}/>}
              {!turn.answer.includes('未核对原文') && ((!turn.news && !turn.newsFrom && /《.+》/.test(turn.answer)) || turn.mode === 'reading' || turn.mode === 'books') && <small className="meta">库外联想 · 未核对原文</small>}
              {turn.news ? <NewsSources news={turn.news} topicId={id} turnId={turn.id} /> :
                turn.newsMiss ? <small className="meta">{newsMiss[turn.newsMiss]} · 本轮未引用新报道</small> :
                turn.newsFrom && positions.has(turn.newsFrom) ?
                  <button className="btn-text meta" onClick={() => props.inspect(turn.newsFrom!)}>查看第 {positions.get(turn.newsFrom)} 轮报道 · 本轮未重新检索</button> :
                  !turn.answer.includes('未联网核实') && (turn.newsSuggestion || /新闻|报道/.test(turn.message + turn.answer)) && <small className="meta">新闻线索 · 未联网核实</small>}
              <div className="studio-message-tools studio-reply-actions">
                <CopyButton text={turn.answer} label="复制回复" />
                <button aria-label="回复" title={reason || '针对这条回复继续聊'} disabled={!!busy || !!reason}
                  onClick={() => { write(message,turn.id); focusInput(); }}><Icon name="reply" /></button>
                <button aria-label="留一句" title="留下原句" onClick={() => selected(turn,'ai')}><Icon name="bookmark" /></button>
                {branchAction}
                {allowed && <button disabled={!!busy} onClick={()=>selected(turn,'ai',setKeep)}>留到构思稿</button>}
                <Associations turn={turn} busy={!!busy} draft={message} automatic={autoNews && !sources.length && !searching} blocked={blocked(turn)} choose={(value,news) => {
                  write(value,turn.id);
                  if (news !== undefined) prepareNews(news);
                  else requestAnimationFrame(focusInput);
                }} />
                {undo && <button disabled={!!busy} onClick={() => void edit({ op:'undo',id:turn.id })}>撤销本轮整理</button>}
              </div>
            </div>}
            {retry && (turn.answer ? <div className="studio-retry">
              <span>回复已保存，整理未完成。</span>
              <button disabled={!model || paused} onClick={() => void submit(turn,'organize')}>只重试整理</button>
            </div> : <RetryReply storageKey={base + ':news-retry:' + turn.id} disabled={!canReply} automatic={autoNews && !turn.sources.length}
              retry={query => void submit(turn,'reply',query)} />)}
          </article>;
        })}
      </Transcript>}
      <div className="studio-composer">
        {clue && clue.idea.id !== hidden && memory && <div className="source-piece">
          <small>本机联想 · {clue.reason}</small><p>{clue.idea.body}</p>
          <div className="ink-actions">
            <button className="btn-text" disabled={!!busy || sources.length >= 5} onClick={() => add(citation(clue.topic,clue.idea))}>仅本轮带入</button>
            <button className="btn-text" onClick={() => hide(clue.idea.id)}>这次略过</button>
            <button className="btn-text" onClick={() => void saveMemory({ ...memory, hidden:[...memory.hidden,clue.idea.id] })
              .catch(() => useUi.getState().showToast({ message:'未能更改联想偏好，请重试。' }))}>不相关，不再提示</button>
          </div>
        </div>}
        {busy && <div className="studio-progress" role="status">{busy}…</div>}
        <div className="studio-box">
          {(origin || replyTo || !!sources.length) && <div className="studio-chips">
            {origin && <button aria-label="编辑出处" title="编辑出处" disabled={!!busy} onClick={()=>editOrigin(true)}>
              <Icon name="paperclip"/><span>{origin.title}</span>
            </button>}
            {replyTo && <button disabled={!!busy} aria-label="移除回复引用" title="移除回复引用" onClick={() => { write(message,''); focusInput(); }}>
              <Icon name="reply" /><span>{replyIndex ? '接着第 ' + replyIndex + ' 轮回复' : '原回复不可用'}</span><Icon name="close" />
            </button>}
            {sources.map(item => <button key={sourceKey(item)} title={item.excerpt} aria-label={'移除摘录「' + item.title + '」'} disabled={!!busy}
              onClick={() => { attach(sources.filter(s => s !== item)); focusInput(); }}>
              <Icon name="folder" /><span>{item.title}</span><Icon name="close" />
            </button>)}
          </div>}
          {searching && <NewsInput query={newsQuery} change={changeNews} inputRef={keywords} next={focusInput} cancel={cancelNews} disabled={!!busy} automatic={autoNews && !sources.length} />}
          <textarea id="studio-input" ref={composer} rows={1} aria-label="写下想法"
            placeholder={searching ? '想结合这些报道聊点什么？' : props.guide ? approaches[props.guide].hint+'…' : last ? '接着聊…' : '读到的一句话，今天遇见的事…'}
            maxLength={6000} value={message} readOnly={!!saving} onChange={e => write(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && running && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                e.preventDefault();
                stop();
              } else if (canReply && isChatSubmit(e)) {
                if (canSend) void submit(input);
                else if (searching && !newsQuery.trim()) keywords.current?.focus();
              }
            }} />
          <div className="studio-toolbar">
            <div className="studio-tools">
              <button className="add-source" aria-label="添加材料" title="添加材料与对话选项" popoverTarget="composer-menu" disabled={!!busy}><Icon name="plus" /></button>
              <div className="composer-menu" id="composer-menu" popover="auto" ref={menu}>
                <button onClick={()=>{menu.current?.hidePopover();editOrigin(true);}}><Icon name="note"/>{origin?'修改出处':'附上出处'}</button>
                <button disabled={sources.length>=5} onClick={()=>{menu.current?.hidePopover(); pick('materials');}}><Icon name="paperclip"/>找材料</button>
                <button disabled={sources.length>=5} onClick={()=>{menu.current?.hidePopover(); pick('topics');}}><Icon name="search"/>找旧话</button>
                {!plan && <button onClick={()=>{menu.current?.hidePopover(); manageRecall(true);}}><Icon name="records"/>跨话题回想</button>}
              {paused ? <button className="studio-resume" title={organize ? '只聊聊 · 恢复整理' : '退出只聊聊'} disabled={!!busy}
                onClick={() => void edit({ op:'settings',paused:false })}>{organize ? '只聊聊 · 恢复整理' : '退出只聊聊'}</button> :
                <label className="studio-organize" title="自动整理到画布">
                  <input type="checkbox" aria-label="自动整理" checked={organize} disabled={!!busy} onChange={e => arrange(e.target.checked)} /><span>自动整理</span>
                </label>}
              </div>
              <NewsMenu enabled={autoNews} change={changeAutoNews} manual={searching} choose={prepareNews} disabled={!!busy} focus={focusInput} />
              <button className="studio-scope" aria-label={scopeLabel} title={scopeLabel} aria-haspopup="dialog" disabled={!!busy} aria-expanded={preview}
                data-custom={!!(only || from || exclude.length)} onClick={() => expand(!preview)}>
                <Icon name="settings" /><span>{only ? '仅本轮' : from || exclude.length ? '自定义范围' : '本轮范围'}</span>
              </button>
              {topic && <GuideControl guide={props.guide} disabled={!!busy} choose={v=>{void props.switchGuide(v).then(focusInput);}}
                append={text=>{
                  const current = props.guide && message===approaches[props.guide].start ? '' : message;
                  const draft = [current,text].filter(Boolean).join('\n');
                  if (draft.length>6000) return useUi.getState().showToast({message:'加入后会超过 6000 字，请先缩短草稿。'});
                  write(draft);
                  requestAnimationFrame(focusInput);
                }}/>}
            </div>
            <div className="studio-tools studio-submit-tools">
              <TopicPersona state={personas} busy={!!busy} focus={focusInput} />
              <TopicModel state={models} busy={!!busy} focus={focusInput} />
              <button className="studio-save" aria-label="只记下" title="只记下，不调用模型" disabled={!ok} onClick={() => void submit({ ...input,chat:false,recall:undefined })}>
                <Icon name="bookmark" /><span>只记下</span>
              </button>
              {running ? <SendButton label="停止" stopping title="停止回复 (Esc)" onClick={() => { stop(); focusInput(); }} /> :
                <SendButton label="发送" title={searching ? '联网查新闻并发送' : 'Enter 发送，Shift + Enter 换行'} aria-keyshortcuts="Enter Control+Enter Meta+Enter" disabled={!canSend} onClick={() => void submit(input)} />}
            </div>
          </div>
        </div>
        <div className="studio-hints">
          {hasRecall && count.isError && <button className="btn-text" onClick={() => void count.refetch()}>未能核对回想范围，重试</button>}
          {recallCount > 0 && <button className="recall-hint" disabled={!!busy} onClick={() => expand(true)} title="查看本轮发送范围或暂停回想">
            <Icon name="records"/>{recall ? '允许回想 · ' + recallCount + ' 个话题' : searching || autoNews ? '查新闻时暂停回想' : '本轮暂停回想'}
          </button>}
          {props.previousDraft && <button className="btn-text" onClick={()=>useUi.getState().setView({kind:'studio',purpose:'plan'})}>
            继续旧版未发送的构思草稿
          </button>}
          {brief && <p>{only ? '制作单仅使用本轮输入和所附摘录。' : '制作单将使用当前对话范围。'}可在「本轮范围」核对。</p>}
          {models.error ? <p role="alert">未能读取模型。<button className="btn-text" onClick={models.retry}>重试</button></p> :
            !models.loading && !model && <p>{models.choices.length ? '请选择一个可用模型。' : <>可以先记下，或<button className="btn-text" onClick={()=>useUi.getState().setView({kind:'settings'})}>配置模型</button>后开始对话。</>}</p>}
          {models.unsaved && <p role="alert">未能保存模型选择，离开话题后请重新确认。</p>}
          {personas.unsaved && <p role="alert">未能保存角色选择，离开话题后请重新确认。</p>}
          {autoNews && !searching && !!sources.length && <p>本轮带有摘录，暂停自动查新闻。</p>}
          {!personas.current && !personas.library.isPending && <p role="alert">原角色已删除或暂时不可用，请重新选择对话角色。</p>}
          {message && <p className={unsaved ? 'field-error' : 'studio-draft'}>{unsaved ? '本机暂存失败，离开前请复制文字。' :
            <>本机草稿 · {message.length}{message.length >= 5500 && ' / 6000'} 字{model && <span>　Enter 发送 · Shift + Enter 换行</span>}</>}</p>}
        </div>
      </div>
    </div>
    {recallSettings && <RecallSettings current={id} model={models.current} close={() => {
      manageRecall(false);
      if (!preview) requestAnimationFrame(focusInput);
    }}/>}
    {preview && !recallSettings && <Modal title="本轮发送范围" width={650} onClose={() => expand(false)}>
      <div className="modal-body ink-flow">
        <p>{model ? models.current?.provider + ' · ' + model.modelId : '未选模型'} · {input.organize ? '由同一模型整理，跳过引用旧话的回复及其转述' : '不整理'}</p>
        <p className="meta">回复最多请求模型 2 次，含可能的复核或查新闻后作答。{input.organize && '自动整理另加 1 次。'}选「只记下」不请求模型。</p>
        {searching ? <p>本轮查新闻 · {newsQuery.trim() ? '关键词「' + newsQuery.trim() + '」' : '请先填写关键词'}。{newsNotice}</p> :
          autoNews && <p>{sources.length ? '本轮带有摘录，暂停自动查新闻。' : '已开启自动查新闻。需要时，' + newsNotice}</p>}
        {personas.current && <details><summary>对话角色 · {personas.current.name}（仅回复时发送设定）</summary>
          <p>{personas.current.style}</p>{personas.current.sample && <p>“{PERSONA_EXAMPLE}” → “{personas.current.sample}”</p>}</details>}
        <label className="choice"><input type="checkbox" checked={only} onChange={e => limit(e.target.checked)} />仅本轮，不使用历史和画布</label>
        {!only && <select className="select" aria-label="历史起点" value={from} onChange={e => start(e.target.value)}>
          <option value="">自动选择更正和近期上下文</option>{active.map(t => <option value={t.id} key={t.id}>从「{t.message.slice(0,28)}」开始</option>)}</select>}
        {!plan && <RecallPreview count={recallCount} reason={recallReason} skipped={skipped} skip={skipRecall}
          recalled={range.data ? (range.data.recalled ?? []) : undefined} manage={() => manageRecall(true)}/>}
        {!!recallCount && <RecipientLine model={models.current}/>}
        {range.data?.recallUnavailable && <p role="alert">有获准话题过长或无法读取。已暂停新回想，可以继续聊天，或在「管理授权」中缩小范围。</p>}
        {range.data?.indexing && <p role="status">正在本机整理 {range.data.indexing.ready} / {range.data.indexing.total} 个话题。现在发送会跳过新回想。</p>}
        {range.isError && <p role="alert">{errorText(range.error)}</p>}
        {!message.trim() && <p>先写下想法，即可核对实际发送内容。</p>}
        {range.data && <>
          <p>实际附带 {range.data.history.length} 轮 · 省略 {(topic?.turns.length ?? 0) - range.data.history.length} 轮</p>
          {range.data.history.map(t => <article className="source-piece" key={t.id}>
            <b>{t.selected ? '联想依据 · 我' : '我'}</b><p>{t.message}</p>
            {t.answer && <p>{t.personaName ?? '墨团'} · AI · {t.answer}</p>}
            {t.reports && <details><summary>沿用上次检索的 {t.reports.length} 条报道</summary>
              {t.reports.map((r,i) => <p key={i}>[{i+1}] {r.dateApprox && '约 '}{r.date} · {r.title}{r.partial ? '（上次已读原文节选）' : r.read && '（上次已读原文）'} {r.snippet}</p>)}</details>}
            <button className="btn-text" onClick={() => omit([...exclude,t.id])}>移除此轮</button>
          </article>)}
          {range.data.board.map(i => <article className="source-piece" key={i.id}>{i.body}<button className="btn-text" onClick={() => omit([...exclude,i.id])}>移除此项</button></article>)}
          <p>本轮 · {range.data.message}</p></>}
        {sources.map(s => <article key={sourceKey(s)} className="source-piece">{s.attribution} · {s.title}<p>{s.excerpt}</p><button className="btn-text" onClick={() => attach(sources.filter(v => v !== s))}>移除摘录</button></article>)}
        {!!exclude.length && <button className="btn-text" onClick={() => omit([])}>重置本轮排除</button>}
        <button className="btn" onClick={() => { expand(false); requestAnimationFrame(focusInput); }}>回到输入</button>
      </div>
    </Modal>}
    {picking === 'materials' && <MaterialPicker current={sources.filter((s): s is Material => s.kind !== 'topic')}
      limit={5 - sources.filter(s => s.kind === 'topic').length} onClose={() => pick(undefined)}
      onPick={items => { attach([...sources,...items]); pick(undefined); requestAnimationFrame(focusInput); }} />}
    {picking === 'topics' && <Modal title="在本机找旧话" onClose={() => pick(undefined)} initialFocus="input">
      <div className="modal-body ink-flow">
        <input className="input" type="search" aria-label="搜索旧话" placeholder="一个细节、一句原话或作品名" value={q} maxLength={6000} onChange={e => search(e.target.value)} />
        <p className="meta">只把选中的摘录附在这一轮。不会默认发送原话题。</p>
        {old.isSuccess && !oldMessages.length && !old.hasNextPage &&
          <p>{q.trim() ? '没找到匹配的旧话，试试更短的关键词。' : '其他话题里还没有可选的摘录。'}</p>}
        {oldMessages.map(s => <button className="ink-tile" key={sourceKey(s)} onClick={() => { add(s); pick(undefined); requestAnimationFrame(focusInput); }}>
          <b>{s.title} · {s.attribution}</b><span>{s.excerpt}</span>
        </button>)}
        <DirectoryMore directory={old}/>
      </div>
    </Modal>}
    {editingOrigin && <OriginPicker value={origin} onChange={updateOrigin} onClose={()=>{editOrigin(false);requestAnimationFrame(focusInput);}}/>}
    {keep && topic && <KeepReply {...keep} topic={topic} onClose={()=>setKeep(undefined)}/>}
    {fork && <Fork close={()=>setFork('')} create={async name=>{await props.fork(fork,name); setFork('');}}/>}
    {clip && <Modal title="留下所选原句" onClose={() => mark(undefined)} initialFocus="textarea">
      <div className="modal-body ink-flow">
        <textarea className="textarea" aria-label="留下的原句" rows={5} maxLength={6000} value={clip.body} onChange={e => mark({ ...clip,body:e.target.value })} />
        <p className="meta">可以截取连续的一段，保留{clip.speaker === 'ai' ? ' AI ' : '你'}的原话及轮次。</p>
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={() => mark(undefined)}>取消</button>
        <button className="btn btn-primary" disabled={!!busy || !clip.body.trim() || clip.body.length > 6000 || !(clip.speaker === 'author' ? clip.turn.message : clip.turn.answer)?.includes(clip.body)}
          onClick={() => void edit({ op:'quote',id:clip.turn.id,body:clip.body,speaker:clip.speaker }).then(ok => { if (ok) mark(undefined); })}>留下</button>
      </div>
    </Modal>}
  </>;
}
