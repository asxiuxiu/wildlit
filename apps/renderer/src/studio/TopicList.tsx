import { useState } from 'react';
import { IDEA_KINDS, IDEA_STATES, type Topic, type TopicAction } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { relativeTime } from '../lib/format';
import { useUi } from '../store';
import { matchReason, readLocal, saveMemory, storeLocal, useMemory, type StudioView } from './topics';

export function TopicList({ topics, purpose, active, navigate, prefix }: {
  topics: Topic[]; purpose: Topic['purpose']; active: string; navigate: (view: StudioView) => void; prefix: string;
}) {
  const [q, search] = useState(() => readLocal(prefix + 'query'));
  const [filter, select] = useState('');
  const [kind, type] = useState('');
  const [days, range] = useState(0);
  const [show, expand] = useState(false);
  const entries = topics.flatMap(t => {
    if (t.purpose !== purpose || (filter === 'archive' ? !t.archived : !q && t.archived)) return [];
    if (days && Date.now() - Date.parse(t.updatedAt) > days * 86400000) return [];
    const options = t.ideas.filter(i => (!filter || filter === 'archive' || filter === i.state) && (!kind || kind === i.kind));
    const texts = [
      ...options.map(i => ({ body:i.body, target:i.id, branch:i.branch })),
      ...(!kind && (!filter || filter === 'archive') ? t.turns.flatMap(turn => [turn.message,turn.answer,...turn.sources.map(s => s.title + ' ' + s.attribution + ' ' + s.excerpt)]
        .flatMap(body => body ? [{ body, target:turn.id,branch:turn.branch }] : [])) : []),
    ];
    const found = texts.find(part => matchReason(q,part.body));
    if (((kind || (filter && filter !== 'archive')) && !options.length) || (q && !found && !matchReason(q,t.title + ' ' + t.question))) return [];
    return [{ topic:t, found, target:found ?? (kind || filter ? texts[0] : undefined) }];
  });
  return <aside className="studio-list ink-flow">
    <div className="ink-search"><input type="search" className="input" aria-label="搜索话题" placeholder="搜原话、书名或细节" value={q} onChange={e => { search(e.target.value); storeLocal(prefix + 'query',e.target.value); }} />
      <button className="btn-text" aria-expanded={show} onClick={() => expand(!show)}>筛选</button></div>
    {show && <div className="ink-flow">
      <select className="select" aria-label="按取舍筛选" value={filter} onChange={e => select(e.target.value)}>
        <option value="">最近</option>{Object.entries(IDEA_STATES).map(([k,v]) => <option key={k} value={k}>{v}</option>)}<option value="archive">归档</option>
      </select>
      <select className="select" aria-label="按想法类型筛选" value={kind} onChange={e => type(e.target.value)}>
        <option value="">所有类型</option>{Object.entries(IDEA_KINDS).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <select className="select" aria-label="最近时间" value={days} onChange={e => range(Number(e.target.value))}><option value="0">不限时间</option><option value="7">七天内</option><option value="30">一个月内</option></select>
    </div>}
    <p className="meta">{q ? '本机找到 ' + entries.length + ' 条' : purpose === 'plan' ? '最近构思' : '最近话题'}</p>
    {!entries.length && (q || filter || kind || days ? <button className="btn-text" onClick={() => { search(''); storeLocal(prefix+'query',''); select(''); type(''); range(0); }}>没有匹配项 · 清除筛选</button>
      : <p className="meta">写下第一句话后，就能从这里继续。</p>)}
    {entries.map(({ topic:t,found,target }) => <button className="studio-entry" key={t.id} aria-current={t.id === active} onClick={() => navigate({
      kind:'studio', purpose, id:t.id, ...(target ? { branch:target.branch, target:target.target } : {}),
    })}>
      <strong>{t.title}</strong>
      {found && <span>{found.body}</span>}
      <small className="meta">{found ? matchReason(q,found.body) : (t.archived ? '已归档' :
        t.turns.some(turn => turn.chat && !turn.answer && !turn.cleared) ? '未完成回复' :
        readLocal(prefix + t.id + ':draft:' + readLocal(prefix + t.id + ':branch')) ? '有草稿' : t.turns.length + ' 轮') + ' · ' + relativeTime(t.updatedAt)}</small>
    </button>)}
    {purpose === 'collect' && <button className="btn-text" onClick={() => useUi.getState().setView({ kind:'method' })}>我的方法</button>}
  </aside>;
}

export function TopicSettings({ topic, topics, edit, remove, onClose }: {
  topic: Topic; topics: Topic[]; edit: (action: TopicAction) => Promise<boolean>; remove: (purge:boolean) => Promise<void>; onClose: () => void;
}) {
  const [title, name] = useState(topic.title);
  const [question, note] = useState(topic.question);
  const [deleting, confirm] = useState(false);
  const memory = useMemory().data;
  const [enabled, enable] = useState(memory?.enabled ?? false);
  const [home, remind] = useState(memory?.home ?? false);
  const [allowed, allow] = useState(memory?.allowed.includes(topic.id) ?? false);
  const [error, fail] = useState('');
  const linked = topics.filter(t => t.turns.some(turn => turn.sources.some(s => s.kind === 'topic' && (s.id === topic.id || s.roots?.includes(topic.id)))));
  async function save() {
    try {
      if (memory) await saveMemory({ ...memory, enabled, home:enabled && home, allowed:[...memory.allowed.filter(item => item !== topic.id),...(allowed ? [topic.id] : [])] });
      if (await edit({ op:'settings',title,question })) onClose();
      else fail('保存未完成，请检查版本。');
    } catch { fail('设置保存失败，请重试。'); }
  }
  return <Modal title="管理话题" onClose={onClose}>
    <div className="modal-body ink-flow">
      <label>标题<input className="input" value={title} maxLength={100} onChange={e => name(e.target.value)} /></label>
      <label>留给下次的问题<textarea className="textarea" rows={2} value={question} maxLength={500} onChange={e => note(e.target.value)} /></label>
      <h3>本机联想</h3>
      <label className="choice"><input type="checkbox" checked={enabled} disabled={!memory} onChange={e => enable(e.target.checked)} />允许在其他话题中提示已授权材料</label>
      <label className="choice"><input type="checkbox" checked={allowed} disabled={!memory} onChange={e => allow(e.target.checked)} />允许提示本话题里已留的卡片</label>
      <label className="choice"><input type="checkbox" checked={home} disabled={!enabled} onChange={e => remind(e.target.checked)} />也在首页提示一条相关旧事</label>
      <p className="meta">仅在本机匹配，不自动发给模型。含一次性材料的内容不参与。单条禁止优先。话题随工作区备份，启用同步后属于全局数据。</p>
      <div className="ink-actions">
        <button className="btn btn-primary" disabled={!title.trim()} onClick={() => void save()}>保存设置</button>
        <button className="btn" onClick={() => void edit({ op:'settings',archived:!topic.archived }).then(ok => { if (ok) onClose(); })}>{topic.archived ? '恢复话题' : '归档话题'}</button>
        <button className="btn-text" onClick={() => confirm(true)}>删除话题…</button>
      </div>
      {deleting && <div className="ink-flow source-piece">
        <p>将删除 {topic.turns.length} 轮对话、{topic.ideas.length} 条想法及历史版本。{linked.length ? '还被引用在「' + linked.map(t => t.title).join('、') + '」。' : '没有关联摘录。'}</p>
        <p>清理摘录会同时移除衍生回复与自动整理。独立改写、备份、导出和已发出的文字仍可能存在。离线设备需完成同步。</p>
        <button className="btn" onClick={() => void remove(false)}>删除原记录，保留引用摘录</button>
        <button className="btn" onClick={() => void remove(true)}>删除并清理关联摘录</button>
        <button className="btn-text" onClick={() => confirm(false)}>取消删除</button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>;
}
