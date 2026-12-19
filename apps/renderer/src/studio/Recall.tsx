import { useState } from 'react';
import type { Topic, TopicMemory, TopicPreview, TopicTurn } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { useUi } from '../store';
import { Icon } from '../workbench/Icon';
import { saveMemory, useMemory } from './topics';

export const recallNotice = '在其他话题随聊时，象外可以把你在已选话题里说过的原话发给当前模型，也包括以后说的话。每轮最多 4 条，每条不超过 300 字。可在「本轮范围」预览或暂停。撤回授权后，已有回复仍会保留。';

function sourceLabel(topic:Topic | undefined, turnId:string, message:string) {
  const turn = topic?.turns.find(t => t.id === turnId);
  if (!topic || !turn) return '旧话';
  const at = new Date(turn.at).toLocaleDateString('zh-CN');
  // 新话题标题通常就是第一句话，避免重复展示整段。
  return message.startsWith(topic.title) ? at + ' · 我的原话' : at + ' · ' + topic.title;
}

export function RecallSettings({ topics, current, close }: {
  topics: Topic[]; current: string; close: () => void;
}) {
  const memory = useMemory();
  const [query, search] = useState('');
  const [changes, change] = useState<Record<string,boolean>>({});
  const [saving, wait] = useState(false);
  const [failed, fail] = useState(false);
  const allowed = memory.data?.recall ?? [];
  const selected = (id:string) => changes[id] ?? allowed.includes(id);
  // 已归档或转为构思的话题不再参与回想，仍可在这里撤回以前的授权。
  const candidates = topics.filter(t => allowed.includes(t.id) || (!t.archived && t.purpose === 'collect'));
  const next = candidates.filter(t => selected(t.id)).map(t => t.id);
  const filtered = candidates.filter(t => t.title.includes(query.trim()));
  const dirty = candidates.some(t => selected(t.id) !== allowed.includes(t.id));
  async function save() {
    if (!memory.data || saving) return;
    wait(true);
    try {
      await saveMemory({ ...memory.data, recall:next });
      close();
    } catch { wait(false); fail(true); }
  }
  return <Modal title="跨话题回想" initialFocus="input[type=search]" onClose={() => { if (!saving) close(); }}>
    <div className="modal-body ink-flow">
      <p>{recallNotice}</p>
      <p className="meta">授权仅在本机生效。归档、已排除的轮次和带一次性摘录的轮次不参与回想。查新闻时暂停回想。</p>
      {memory.isError ? <p role="alert">读取授权失败。<button className="btn-text" onClick={() => void memory.refetch()}>重试</button></p> :
        !memory.data ? <p role="status">正在读取授权…</p> :
        !candidates.length ? <p>还没有可选的话题。聊过几句后，随时可以回来选择。</p> : <>
          <input type="search" className="input" aria-label="按标题查找话题" placeholder="按标题查找话题" value={query} onChange={e => search(e.target.value)} />
          <div className="recall-topics">
            {!filtered.length && <p>没有匹配的话题，试试更短的关键词。</p>}
            {filtered.map(t => <label key={t.id} className="choice">
              <input type="checkbox" checked={selected(t.id)} disabled={saving}
                onChange={e => change({ ...changes, [t.id]:e.target.checked })}/>
              <span>{t.title}</span>
              <small>{t.archived || t.paused || t.purpose !== 'collect' ? '已停用' : t.id === current ? '当前话题' : new Date(t.updatedAt).toLocaleDateString('zh-CN')}</small>
            </label>)}
          </div>
        </>}
      {failed && <p className="field-error" role="alert">未能保存授权，选择已保留，请重试。</p>}
    </div>
    <div className="modal-actions">
      {!!next.length && <button className="btn-text recall-clear" disabled={saving || memory.isError}
        onClick={() => change(Object.fromEntries(candidates.map(t => [t.id,false])))}>清空选择（{next.length}）</button>}
      <button className="btn" disabled={saving} onClick={close}>取消</button>
      <button className="btn btn-primary" disabled={!dirty || saving || memory.isError} onClick={() => void save()}>
        {saving ? '正在保存…' : '保存授权'}
      </button>
    </div>
  </Modal>;
}

export function RecallPreview({ topics, recalled, reason, count, skipped, skip, manage }: {
  topics: Topic[]; recalled?: TopicPreview['recalled']; reason: string; count: number;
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
          <small>{sourceLabel(topics.find(t => t.id === r.topicId), r.turnId, r.message)}</small>
          <p>{r.message}</p>
        </blockquote>)}</> : <p>可从 {count} 个已授权话题中选择原话。输入后可查看。</p>}
  </section>;
}

// 已发送记录只存来源指针。回看时遵守原话题后来设置的隐藏与排除。
export function RecalledSources({ refs, topics, memory, trail }: {
  refs: NonNullable<TopicTurn['recalled']>; topics: Topic[]; memory?: TopicMemory; trail?: string;
}) {
  return <details className="recall-sources">
    <summary>本轮发给模型的旧话 · {refs.length} 条</summary>
    {refs.map(({topicId,turnId}) => {
      const topic = topics.find(t => t.id === topicId);
      const turn = topic?.turns.find(t => t.id === turnId);
      if (!memory || !topic || !turn || turn.excluded || turn.cleared || topic.archived ||
          topic.ideas.some(i => i.turns.includes(turnId) && (i.blocked || memory.hidden.includes(i.id)))) {
        return <p key={turnId}>原话已隐藏或暂时不可用。</p>;
      }
      return <blockquote key={turnId}>
        <button title="回到这句原话" onClick={() => useUi.getState().setView({
          kind:'studio', purpose:topic.purpose, id:topicId, target:turnId, branch:turn.branch, back:trail ? {kind:'trails',id:trail} : undefined,
        })}>{sourceLabel(topic,turnId,turn.message)}<Icon name="arrowUpRight"/></button>
        <p>{turn.message}</p>
      </blockquote>;
    })}
  </details>;
}
