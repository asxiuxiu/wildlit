import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sameRecipient } from '@inkframe/shared';
import type { RecallHistory, RecallHistoryQuery } from '@inkframe/shared';
import { api } from '../lib/api';
import { RecipientLine } from './RecallTarget';
import type { TopicModelState } from './TopicModel';
import type { TopicMemory, TopicPreview, TopicTurn } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { saveMemory, useMemory, useTopicDirectory } from './topics';
import { DirectoryMore } from './DirectoryMore';

export const recallNotice = '随聊时，象外可以把已选话题里过去和以后的原话发给你确认的模型。每轮最多 2 条，每条不超过 300 字。可在「本轮范围」预览或暂停。撤回后保留已有回复，已经发出的内容无法追回。';

export function RecallSettings({ current, close, model }: {
  model:TopicModelState['current'];
  current: string; close: () => void;
}) {
  const memory = useMemory();
  const [query, search] = useState('');
  const [changes, change] = useState<Record<string,boolean>>({});
  const [saving, wait] = useState(false);
  const [failed, fail] = useState(false);
  const allowed = new Set(memory.data?.recall);
  const [confirmTarget,confirm] = useState('');
  const needsTarget = !!allowed.size && !sameRecipient(memory.data?.recipient,model?.recipient);
  const changeTarget = !!model?.recipient && confirmTarget === JSON.stringify(model.recipient);
  const selected = (id:string) => changes[id] ?? allowed.has(id);
  const candidates = useTopicDirectory({scope:'recall',query:query.trim()});
  // 翻页、搜索和清空不会意外撤销未展示的选择，也不会恢复已经撤销的条目。
  const next = [...new Set([...allowed,...Object.keys(changes)])].filter(selected);
  const dirty = Object.keys(changes).some(id => selected(id) !== allowed.has(id));
  async function save() {
    if (!memory.data || saving) return;
    wait(true);
    try {
      await saveMemory({ ...memory.data, recall:next,
        recipient:!allowed.size || changeTarget ? model?.recipient : memory.data.recipient });
      close();
    } catch { wait(false); fail(true); }
  }
  return <Modal title="跨话题回想" initialFocus="input[type=search]" onClose={() => { if (!saving) close(); }}>
    <div className="modal-body ink-flow">
      <p>{recallNotice}</p>
      <RecipientLine model={model}/>
      {needsTarget && !!next.length && <label className="choice">
        <input type="checkbox" checked={changeTarget} disabled={!model?.recipient || saving}
          onChange={e=>confirm(e.target.checked ? JSON.stringify(model?.recipient) : '')}/>
        允许将已选的 {next.length} 个话题用于当前接收方，替换之前的许可
      </label>}
      <p className="meta">授权仅在本机生效。归档、已排除的轮次和带一次性摘录的轮次不参与回想。查新闻时暂停回想。</p>
      {memory.isError ? <p role="alert">读取授权失败。<button className="btn-text" onClick={() => void memory.refetch()}>重试</button></p> :
        !memory.data ? <p role="status">正在读取授权…</p> : <>
          <input type="search" className="input" aria-label="按标题查找话题" placeholder="按标题查找话题" value={query} maxLength={6000} onChange={e => search(e.target.value)} />
          <div className="recall-topics">
            {candidates.isSuccess && !candidates.items.length && <p>{query.trim() ? '没有匹配的话题，试试更短的关键词。' : '还没有可选的话题。聊过几句后，随时可以回来选择。'}</p>}
            {candidates.items.map(t => <label key={t.id} className="choice">
              <input type="checkbox" checked={selected(t.id)} disabled={saving}
                onChange={e => change({ ...changes, [t.id]:e.target.checked })}/>
              <span>{t.title}</span>
              <small>{t.archived || t.paused || t.purpose !== 'collect' ? '已停用' : t.id === current ? '当前话题' : new Date(t.updatedAt).toLocaleDateString('zh-CN')}</small>
            </label>)}
            <DirectoryMore directory={candidates}/>
          </div>
        </>}
      {failed && <p className="field-error" role="alert">未能保存授权，选择已保留，请重试。</p>}
    </div>
    <div className="modal-actions">
      {!!next.length && <button className="btn-text recall-clear" disabled={saving || memory.isError}
        onClick={() => change(Object.fromEntries([...allowed].map(id => [id,false])))}>清空选择（{next.length}）</button>}
      <button className="btn" disabled={saving} onClick={close}>取消</button>
      <button className="btn btn-primary" disabled={(!dirty && !changeTarget) || saving || memory.isError ||
        (next.some(id=>!allowed.has(id)) && (!model?.recipient || (needsTarget && !changeTarget)))} onClick={() => void save()}>
        {saving ? '正在保存…' : '保存授权'}
      </button>
    </div>
  </Modal>;
}

export function RecallPreview({ recalled, reason, count, skipped, skip, manage }: {
  recalled?: TopicPreview['recalled']; reason: string; count: number;
  skipped: boolean; skip: (value:boolean) => void; manage: () => void;
}) {
  return <section className="recall-preview" aria-label="跨话题回想">
    <div className="ink-actions">
      {count && !reason ? <label className="choice">
        <input type="checkbox" checked={!skipped} onChange={e => skip(!e.target.checked)} />本轮允许回想其他话题
      </label> : <span>跨话题回想</span>}
      <button className="btn-text" onClick={manage}>管理授权</button>
    </div>
    {!count ? <p>可在其他话题中使用你授权的原话。</p> :
      reason || skipped ? <p>{reason || '仅本轮跳过回想，下一轮恢复。'}</p> :
      recalled ? <><p>{recalled.length ? '本轮会发给当前模型的旧话' : '本轮没有附带旧话。'}</p>
        {recalled.map(r => <blockquote key={r.turnId}>
          <small>{r.at && new Date(r.at).toLocaleDateString('zh-CN') + ' · '}我的原话</small>
          <p>{r.message}</p>
        </blockquote>)}</> : <p>可从 {count} 个已授权话题中选择原话。输入后可查看。</p>}
  </section>;
}

// 展开时从接收回复反查当时发送的版本，不把来源话题的最新内容直接当成历史。
interface RecalledProps extends RecallHistoryQuery {
  refs: NonNullable<TopicTurn['recalled']>; memory?: TopicMemory; trail?: boolean;
}
export function RecalledSources(props:RecalledProps) {
  const [open,toggle] = useState(false);
  return <details className="recall-sources" onToggle={e => toggle(e.currentTarget.open)}>
    <summary>本轮发给模型的旧话 · {props.refs.length} 条</summary>
    {open && <History {...props}/>}
  </details>;
}

function History({topicId,turnId,refs,memory,trail}:RecalledProps) {
  const source = useQuery({
    queryKey:['topic-sources','recall-history',topicId,turnId,memory?.revision],
    queryFn:({signal}) => api.topicRecallHistory({topicId,turnId},signal),
    staleTime:0, gcTime:0, retry:false,
  });
  if (source.isPending || source.isFetching) return <small role="status">正在核对原话…</small>;
  if (source.isError) return <button onClick={() => void source.refetch()}>读取失败，重试</button>;
  return refs.map(ref => <RecalledItem key={ref.topicId + '/' + ref.turnId} inTopic={topicId} memory={memory} trail={trail}
    item={source.data.find(r => r.topicId === ref.topicId && r.turnId === ref.turnId)}/>);
}

function RecalledItem({item,memory,trail,inTopic}:{
  item?:RecallHistory[number]; memory?:TopicMemory; trail?:boolean; inTopic:string;
}) {
  if (item?.status === 'unknown') return <p>旧版未记录原话版本，无法核对当时发送的内容。</p>;
  if (item?.status !== 'available') return <p>原话已变化、隐藏或暂时不可用。</p>;
  const {topicId,turnId,at,message} = item;
  return <blockquote>
    <button title="回到这句原话" onClick={() => useUi.getState().setView({
      kind:'studio', purpose:'collect', id:topicId, target:turnId, branch:'', back:trail ? {kind:'trails',id:inTopic} : undefined,
    })}>{new Date(at).toLocaleDateString('zh-CN')} · 我的原话<Icon name="arrowUpRight"/></button>
    <p>{message}</p>
    {!trail && memory && <DismissRecall {...{topicId,turnId,inTopic,memory}}/>}
  </blockquote>;
}

function DismissRecall({memory,inTopic,topicId,turnId}:NonNullable<TopicMemory['dismissed']>[number] & {memory:TopicMemory}) {
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState(false);
  const pairs = memory.dismissed ?? [];
  const others = pairs.filter(r=>r.inTopic !== inTopic || r.topicId !== topicId || r.turnId !== turnId);
  const dismissed = others.length !== pairs.length;
  async function toggle() {
    setSaving(true);
    setError(false);
    try { await saveMemory({...memory,dismissed:dismissed ? others : [...pairs,{inTopic,topicId,turnId}]}); }
    catch { setError(true); }
    finally { setSaving(false); }
  }
  return <>
    <button className="btn-text" disabled={saving} onClick={()=>void toggle()}
      title="只影响本机当前话题的自动回想，不删除原话">
      {dismissed ? '本话题不再联想这句 · 撤销' : '这两件事没关系'}
    </button>
    {error && <small role="alert">未能保存，原话已保留。请重试。</small>}
  </>;
}
