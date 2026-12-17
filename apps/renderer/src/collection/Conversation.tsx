import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DIALOGUE_MODES, type DialogueInput, type ReflectionDetail } from '@inkframe/shared';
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
  const past = dialogue.filter(item => item.revision === note.revision);
  const prompt = DIALOGUE_MODES[mode][1];
  async function send() {
    if (!model.data || busy) return;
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
  return <section className="panel ink-section ink-flow">
    <h2>和 AI 讨论</h2>
    <p className="meta">先说说你的理由。不同意回复，也可以保留原来的判断。</p>
    <div className="ink-actions">
      {(Object.keys(DIALOGUE_MODES) as Array<DialogueInput['mode']>).map(key =>
        <button className="quick-chip" type="button" aria-pressed={key === mode} key={key} disabled={busy} onClick={() => { choose(key); field.current?.focus(); }}>{DIALOGUE_MODES[key][0]}</button>)}
    </div>
    <p className="ink-prompt">{prompt}</p>
    <textarea ref={field} className="textarea" rows={3} maxLength={1800} value={message} readOnly={busy} aria-label="我想讨论的问题" placeholder="补充具体疑问，留空则发送上面的问题" onChange={e => setMessage(e.target.value)}
      onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />
    {note.connections.length > 0 && <label className="choice"><input type="checkbox" disabled={busy} checked={sources} onChange={e => includeSources(e.target.checked)} />附上 {note.connections.length} 条关联材料的摘录与来源</label>}
    {past.length > 0 && <label className="choice"><input type="checkbox" disabled={busy} checked={history} onChange={e => includeHistory(e.target.checked)} />附上本版最近 {Math.min(past.length, 3)} 轮对话</label>}
    {model.data ? <p className="meta">将向 {model.data.modelId} 发送本版标题、来源类别、态度、观察、疑问、创作想法、本次问题和勾选内容。</p> :
      model.isLoading ? <p className="meta">正在读取模型…</p> : <p className="meta">请在设置中选择默认模型。<button className="btn-text" onClick={() => void model.refetch()}>重新检查</button></p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="ink-actions"><button className="btn btn-primary" type="button" disabled={busy || !model.data} onClick={() => void send()}>{busy ? '正在讨论…' : '发送问题'}</button>
      {busy && <button className="btn" onClick={() => controller.current?.abort()}>取消</button>}
      <button className="btn-text" onClick={onRevise}>写下我的新看法</button>
    </div>
    {dialogue.length > 0 && <h3>讨论记录 · {dialogue.length}</h3>}
    {[...dialogue].reverse().map((turn, i) => <details className="ink-turn" key={turn.id} open={i === 0}>
      <summary>第 {turn.revision} 版 · {DIALOGUE_MODES[turn.mode][0]} · {new Date(turn.at).toLocaleDateString()}</summary>
      <p>{turn.message}</p><span className="meta">AI 的回应 · {turn.modelId}</span><p>{turn.answer}</p>
    </details>)}
  </section>;
}
