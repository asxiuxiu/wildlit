import { useState } from 'react';
import { TopicSyncConflicts } from './TopicSyncConflicts';
import type { Topic, TopicAction } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { saveMemory, useMemory, useTopicDirectory } from './topics';
import { DirectoryMore } from './DirectoryMore';
import { recallNotice } from './Recall';
import { RecipientLine } from './RecallTarget';
import { sameRecipient } from '@inkframe/shared';
import type { TopicModelState } from './TopicModel';

export function DeleteTopic({ topic, remove, onClose }: {
  topic:Topic; remove:(topic:Topic,purge:boolean) => Promise<void>; onClose:() => void;
}) {
  const [purge, clear] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState('');
  const links = useTopicDirectory({scope:'all', linkedTo:topic.id});
  const linked = links.items;
  const plan = topic.purpose === 'plan';
  async function confirm() {
    if (pending || !links.isSuccess) return;
    wait(true);
    fail('');
    try { await remove(topic,purge && !!linked.length); }
    catch (e) { fail(errorText(e)); wait(false); }
  }
  return <Modal title={plan ? '删除这份构思？' : '删除这条积累话题？'} width={470}
    initialFocus="[data-cancel]" onClose={() => { if (!pending) onClose(); }}>
    <div className="modal-body ink-flow studio-delete">
      <strong>{topic.title}</strong>
      <p>将删除 {topic.turns.length} 轮对话、{topic.ideas.length} 条想法、历史版本、本机参考板和草稿。{plan && '该世界的所有分支、生成的图片和视频也会一起删除。'}删除后无法撤销。</p>
      {topic.planId && <p>关联的手写构思会保留。</p>}
      {!!linked.length && <>
        <p>以下话题引用或回想过它。默认保留已存的摘录和回复。{links.hasNextPage && '清理也会影响尚未展开的关联话题。'}</p>
        <ul>{linked.map(t => <li key={t.id}>{t.purpose === 'plan' ? '构思' : '积累'} · {t.title}</li>)}</ul>
        <label className="choice"><input type="checkbox" disabled={pending} checked={purge} onChange={e => clear(e.target.checked)} />同时清理关联摘录、衍生回复和自动整理</label>
      </>}
      <DirectoryMore directory={links}/>
      <p className="meta">启用同步后，删除会同步到其他设备。已有备份、导出和独立改写会保留。</p>
      {error && <p role="alert" className="field-error">删除未完成。{error}</p>}
    </div>
    <div className="modal-actions">
      <button data-cancel className="btn" disabled={pending} onClick={onClose}>取消</button>
      <button className="btn studio-delete-confirm" disabled={pending || !links.isSuccess} onClick={() => void confirm()}>
        {pending ? '正在删除…' : error ? '重试删除' : purge && linked.length ? '删除并清理摘录' : '确认删除'}
      </button>
    </div>
  </Modal>;
}

export function TopicSettings({ topic, edit, model, onDelete, onClose }: {
  model:TopicModelState['current'];
  topic: Topic; edit: (action: TopicAction) => Promise<boolean>; onDelete: () => void; onClose: () => void;
}) {
  const [title, name] = useState(topic.title);
  const [question, note] = useState(topic.question);
  const query = useMemory();
  const memory = query.data;
  const [options, setOptions] = useState<{enabled?:boolean; home?:boolean; allowed?:boolean; recall?:boolean}>({});
  const enabled = options.enabled ?? memory?.enabled ?? false;
  const home = options.home ?? memory?.home ?? false;
  const allowed = options.allowed ?? memory?.allowed.includes(topic.id) ?? false;
  const recall = options.recall ?? memory?.recall?.includes(topic.id) ?? false;
  const mismatch = !!memory?.recall?.length && !sameRecipient(memory.recipient,model?.recipient);
  const [saving, wait] = useState(false);
  const [error, fail] = useState('');
  async function save() {
    if (saving) return;
    wait(true);
    try {
      if (!await edit({ op:'settings',title,question })) { fail('保存未完成，请检查版本。'); return; }
      if (memory && Object.keys(options).length) {
        await saveMemory({ ...memory, enabled, home:enabled && home,
          allowed:[...memory.allowed.filter(item => item !== topic.id),...(allowed ? [topic.id] : [])],
          ...(options.recall === true ? {recipient:model?.recipient} : {}),
          ...(options.recall === undefined ? {} : { recall:[...(memory.recall ?? []).filter(item => item !== topic.id),...(recall ? [topic.id] : [])] }),
        });
      }
      onClose();
    } catch { fail('本机联想或回想设置未能保存，请重试。'); }
    finally { wait(false); }
  }
  return <Modal title="管理话题" onClose={() => { if (!saving) onClose(); }}>
    <div className="modal-body ink-flow">
      <label>标题<input className="input" value={title} maxLength={100} onChange={e => name(e.target.value)} /></label>
      <label>留给下次的问题<textarea className="textarea" rows={2} value={question} maxLength={500} onChange={e => note(e.target.value)} /></label>
      <TopicSyncConflicts topic={topic} />
      {query.isError && <p role="alert">未能读取联想授权。<button className="btn-text" onClick={() => void query.refetch()}>重试</button></p>}
      {topic.purpose === 'collect' && <>
        <h3>跨话题回想</h3>
        <RecipientLine model={model} />
        {mismatch && <p className="meta">回想暂时关闭。请在「跨话题回想」中确认当前接收方，或切回之前的模型。</p>}
        <label className="choice"><input type="checkbox" checked={recall} disabled={!memory || saving || ((!model?.recipient || mismatch || topic.archived) && !recall)} onChange={e => setOptions({ ...options, recall:e.target.checked })} />允许模型回想这个话题里的原话</label>
        <p className="meta">{topic.archived ? '归档时暂停回想。' : ''}{recallNotice}</p>
      </>}
      <h3>本机联想</h3>
      <label className="choice"><input type="checkbox" checked={enabled} disabled={!memory || saving} onChange={e => setOptions({ ...options, enabled:e.target.checked })} />允许在其他话题中提示已授权材料</label>
      <label className="choice"><input type="checkbox" checked={allowed} disabled={!memory || saving} onChange={e => setOptions({ ...options, allowed:e.target.checked })} />允许提示本话题里已留的卡片</label>
      <label className="choice"><input type="checkbox" checked={home} disabled={!enabled || saving} onChange={e => setOptions({ ...options, home:e.target.checked })} />新对话时也提示相关旧事</label>
      <p className="meta">仅在本机匹配，不自动发给模型。含一次性材料的内容不参与。单条禁止优先。话题随工作区备份，启用同步后属于全局数据。</p>
      <div className="ink-actions">
        <button className="btn btn-primary" disabled={!title.trim() || saving} onClick={() => void save()}>保存设置</button>
        <button className="btn" disabled={saving} onClick={() => void edit({ op:'settings',archived:!topic.archived }).then(ok => { if (ok) onClose(); })}>{topic.archived ? '恢复话题' : '归档话题'}</button>
        <button className="btn-text btn-text-danger" disabled={saving} onClick={onDelete}>{topic.purpose === 'plan' ? '删除构思…' : '删除话题…'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>;
}
