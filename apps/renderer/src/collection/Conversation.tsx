import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DIALOGUE_MODES, type DialogueInput, type ReflectionDetail } from '@inkframe/shared';
import { CopyButton, isChatSubmit, SendButton } from '../components/DiscussionControls';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';

export function Conversation({ data, onRevise }: { data: ReflectionDetail; onRevise: () => void }) {
  const { current: note, dialogue } = data;
  const model = useQuery({ queryKey: ['default-model'], queryFn: api.getDefaultModel, staleTime: 0 });
  const [mode, choose] = useState<DialogueInput['mode']>('explore');
  const [message, setMessage] = useState('');
  const [sources, includeSources] = useState(false);
  const [history, includeHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const past = dialogue.filter(item => item.revision === note.revision);
  const prompt = DIALOGUE_MODES[mode][1];
  useLayoutEffect(() => {
    const list = log.current;
    if (!list || !follow.current) return;
    const turn = list.lastElementChild as HTMLElement | null;
    if (turn) list.scrollTop = turn.offsetTop;
  }, [dialogue.length]);

  function stop() {
    controller.current?.abort();
    field.current?.focus();
  }

  async function send() {
    if (!model.data || busy || controller.current) return;
    follow.current = true;
    field.current?.focus();
    setError('');
    setBusy(true);
    const request = new AbortController();
    controller.current = request;
    try {
      await api.discussReflection(note.id, { ...model.data, revision: note.revision, message: message.trim() || prompt, mode, includeSources: sources, includeHistory: history }, request.signal);
      setMessage('');
      await queryClient.invalidateQueries({ queryKey: ['reflection', note.id] });
    } catch (e) { setError(request.signal.aborted ? '已停止等待，输入已保留。' : errorText(e)); }
    finally { setBusy(false); controller.current = null; }
  }
  return <section className="panel ink-section ink-flow reflection-chat" onKeyDown={event => {
    if (busy && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      stop();
    }
  }}>
    <div className="ink-search">
      <h2>和 AI 讨论</h2>
      <button type="button" className="btn-text" onClick={onRevise} disabled={busy}>写下我的新看法</button>
    </div>
    {dialogue.length ? <div className="reflection-log" role="log" ref={log} aria-label="讨论记录" aria-busy={busy}
      onScroll={event => {
        const list = event.currentTarget;
        follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      }}>
      {dialogue.map(turn => {
        const meta = `第 ${turn.revision} 版 · ${DIALOGUE_MODES[turn.mode][0]} · ${new Date(turn.at).toLocaleDateString()}`;
        const exchange = <>
          <div className="reflection-question"><p>{turn.message}</p></div>
          <div className="msg-label">
            <span className="msg-author">AI</span>
            <span className="msg-model" title={turn.modelId}>{turn.modelId}</span>
            <CopyButton text={turn.answer} />
          </div>
          <p>{turn.answer}</p>
        </>;
        return turn.revision === note.revision
          ? <article className="ink-turn" key={turn.id}><span className="meta">{meta}</span>{exchange}</article>
          : <details className="ink-turn" key={turn.id}><summary>{meta}</summary>{exchange}</details>;
      })}
    </div> : <p className="meta">选一个角度开始讨论。只有你能修改自己的记录。</p>}
    <div className="ink-actions reflection-modes" role="group" aria-label="讨论角度">
      {(Object.keys(DIALOGUE_MODES) as Array<DialogueInput['mode']>).map(key =>
        <button className="quick-chip" type="button" aria-pressed={key === mode} title={DIALOGUE_MODES[key][1]}
          key={key} disabled={busy} onClick={() => { choose(key); field.current?.focus(); }}>{DIALOGUE_MODES[key][0]}</button>)}
    </div>
    <div className="reflection-scope">
      {note.connections.length > 0 && <label className="choice"><input type="checkbox" disabled={busy} checked={sources} onChange={e => includeSources(e.target.checked)} />附上 {note.connections.length} 条关联材料的摘录与来源</label>}
      {past.length > 0 && <label className="choice"><input type="checkbox" disabled={busy} checked={history} onChange={e => includeHistory(e.target.checked)} />附上本版最近 {Math.min(past.length, 3)} 轮对话</label>}
    </div>
    {error && <div className="discussion-error" role="alert">
      <p>{error}</p>
      <div className="discussion-error-actions">
        <button type="button" className="btn btn-sm" disabled={!model.data || busy} onClick={() => void send()}>重试</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setError(''); field.current?.focus(); }}>继续编辑</button>
      </div>
    </div>}
    <div className="chat-form">
      <textarea ref={field} className="chat-field" rows={2} maxLength={1800} value={message} readOnly={busy}
        aria-label="我想讨论的问题" placeholder={prompt} onChange={e => { setMessage(e.target.value); setError(''); }}
        onKeyDown={e => { if (model.data && isChatSubmit(e)) void send(); }} />
      <div className="chat-toolbar">
        {busy ? <span role="status" className="meta">正在讨论…</span> : model.data ?
          <span className="meta msg-model" title={model.data.modelId}>{model.data.modelId}</span> :
          <span className="meta">{model.isLoading ? '正在读取模型…' : '尚未选择模型'}</span>}
        {busy ? <SendButton stopping label="停止讨论" onClick={stop} /> :
          <SendButton label="发送问题" disabled={!model.data} onClick={() => void send()} />}
      </div>
    </div>
    {model.data ? <p className="meta">将发送本版标题、来源类别、态度、观察、疑问、创作想法和勾选项。{!message.trim() && '留空时发送框内的示例问题。'}</p> :
      !model.isLoading && <p className="meta">{model.isError ? '读取模型失败。' : '请在设置中选择默认模型。'} <button className="btn-text" onClick={() => void model.refetch()}>重新检查</button></p>}
  </section>;
}
