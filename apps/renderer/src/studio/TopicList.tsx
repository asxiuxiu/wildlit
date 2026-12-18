import { useEffect, useRef, useState } from 'react';
import { IDEA_KINDS, IDEA_STATES, type Topic, type TopicAction } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { Icon } from '../workbench/Icon';
import { modifier } from '../lib/shortcut';
import { relativeTime } from '../lib/format';
import { useUi } from '../store';
import { useTopicRuns } from './runs';
import { matchReason, readLocal, saveMemory, storeLocal, useMemory, type StudioView } from './topics';

export function TopicList({ topics, purpose, active, navigate, prefix, onDelete, busy, fresh, close, searchRequest }: {
  topics: Topic[]; purpose: Topic['purpose']; active: string; navigate: (view: StudioView) => void; prefix: string;
  onDelete: (topic: Topic) => void; busy: boolean;
  fresh: () => void; close: () => void; searchRequest: number;
}) {
  const pending = useTopicRuns(s => s.pending);
  const [q, search] = useState(() => readLocal(prefix + 'query'));
  const [filter, select] = useState('');
  const [kind, type] = useState('');
  const [days, range] = useState(0);
  const [show, expand] = useState(false);
  const [searching, setSearching] = useState(!!q);
  const field = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const plan = purpose === 'plan';
  const filtered = !!(filter || kind || days);
  const setView = useUi(s => s.setView);
  const toggleSearch = (open: boolean) => {
    setSearching(open);
    if (open) {
      field.current?.focus();
      field.current?.select();
    } else {
      search('');
      storeLocal(prefix + 'query', '');
      searchButton.current?.focus();
    }
  };
  useEffect(() => {
    if (searchRequest) toggleSearch(true);
  }, [searchRequest]);
  useEffect(() => {
    document.querySelector('.studio-list [aria-current=true]')?.scrollIntoView({ block:'nearest' });
  }, [active]);
  const entries = topics.flatMap(t => {
    if (t.purpose !== purpose || (filter === 'archive' ? !t.archived : !q && t.archived)) return [];
    if (days && Date.now() - Date.parse(t.updatedAt) > days * 86400000) return [];
    // 普通列表只读标题和状态，输入检索词后再遍历原文。
    if (!q && !kind && !filter) return [{ topic:t, found:undefined, target:undefined }];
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
  return <aside id="studio-history" className="studio-list" aria-label={plan ? '构思列表' : '话题列表'} data-region="sidebar" tabIndex={-1}>
    <div className="studio-list-heading">
      <h2>{plan ? '构思' : '积累'}</h2>
      <button className="icon-button" aria-label="筛选" title="筛选" aria-expanded={show} data-filtered={filtered} onClick={() => expand(!show)}><Icon name="filter" /></button>
      <button className="icon-button" ref={searchButton} aria-label={searching ? '关闭搜索' : '搜索话题'} aria-expanded={searching}
        title={searching ? '关闭搜索' : '搜索话题（' + modifier + '+F）'} onClick={() => toggleSearch(!searching)}>
        <Icon name={searching ? 'close' : 'search'} />
      </button>
      <button className="icon-button studio-close-list" aria-label="返回对话" onClick={close}><Icon name="panelLeft" /></button>
    </div>
    {searching && <input ref={field} autoFocus type="search" className="input studio-query" aria-label="搜索话题" placeholder="搜原话、书名或细节" value={q}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggleSearch(false); }
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          const first = document.querySelector<HTMLButtonElement>('.studio-list .studio-entry');
          if (e.key === 'Enter') first?.click(); else first?.focus();
        }
      }}
      onChange={e => { search(e.target.value); storeLocal(prefix + 'query',e.target.value); }} />}
    {show && <div className="ink-flow studio-filters">
      <select className="select" aria-label="按取舍筛选" value={filter} onChange={e => select(e.target.value)}>
        <option value="">最近</option>{Object.entries(IDEA_STATES).map(([k,v]) => <option key={k} value={k}>{v}</option>)}<option value="archive">归档</option>
      </select>
      <select className="select" aria-label="按想法类型筛选" value={kind} onChange={e => type(e.target.value)}>
        <option value="">所有类型</option>{Object.entries(IDEA_KINDS).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <select className="select" aria-label="最近时间" value={days} onChange={e => range(Number(e.target.value))}><option value="0">不限时间</option><option value="7">七天内</option><option value="30">一个月内</option></select>
    </div>}
    <button className="studio-shortcut" title={modifier + '+N'} aria-label={plan ? '＋ 新构思' : '＋ 新话题'} onClick={fresh}>
      <Icon name="newChat" />{plan ? '新构思' : '新话题'}
    </button>
    <button className="studio-shortcut" onClick={() => setView(plan ? { kind:'plan' } : { kind:'collection' })}>
      <Icon name="folder" />{plan ? '手写构思与模板' : '记录与方法'}
    </button>
    {!plan && <button className="studio-shortcut" onClick={() => setView({ kind:'method' })}><Icon name="method" />我的方法</button>}
    <div className="studio-recent">
      <span>{q || filtered ? '本机找到 ' + entries.length + ' 条' : plan ? '最近构思' : '最近话题'}</span>
      {(q || filtered) && <button className="btn-text" onClick={() => { search(''); storeLocal(prefix+'query',''); select(''); type(''); range(0); }}>清除筛选</button>}
    </div>
    {!entries.length && <p className="meta">{q || filtered ? '没有匹配项，试试其他关键词或筛选条件。' : '写下第一句话后，就能从这里继续。'}</p>}
    <div className="studio-history">
      {entries.map(({ topic:t,found,target }) => {
        const state = pending[t.id]?.label ?? (t.archived ? '已归档' :
          t.turns.some(turn => turn.chat && !turn.answer && !turn.cleared && !turn.excluded) ? '未完成回复' :
          readLocal(prefix + t.id + ':draft:' + readLocal(prefix + t.id + ':branch')) ? '有草稿' : '');
        return <div className="studio-history-item" key={t.id}>
          <button className="studio-entry" aria-current={t.id === active}
            title={t.title + ' · ' + t.turns.length + ' 轮 · ' + relativeTime(t.updatedAt)}
            onClick={() => navigate({ kind:'studio', purpose, id:t.id, ...(target ? { branch:target.branch, target:target.target } : {}) })}>
            <strong>{t.title}</strong>
            {found && <span>{found.body}</span>}
            {(state || found) && <small className="meta">{found ? matchReason(q,found.body) : state}</small>}
          </button>
          <button className="icon-button studio-trash" disabled={busy || !!pending[t.id]} title={plan ? '删除构思' : '删除话题'}
            aria-label={'删除' + (plan ? '构思' : '话题') + '「' + t.title + '」'} onClick={() => onDelete(t)}>
            <Icon name="trash" />
          </button>
        </div>;
      })}
    </div>
  </aside>;
}

export function DeleteTopic({ topic, topics, remove, onClose }: {
  topic:Topic; topics:Topic[]; remove:(topic:Topic,purge:boolean) => Promise<void>; onClose:() => void;
}) {
  const [purge, clear] = useState(false);
  const [pending, wait] = useState(false);
  const [error, fail] = useState('');
  const linked = topics.filter(t => t.turns.some(turn => turn.sources.some(s => s.kind === 'topic' && (s.id === topic.id || s.roots?.includes(topic.id)))));
  const plan = topic.purpose === 'plan';
  async function confirm() {
    if (pending) return;
    wait(true);
    fail('');
    try { await remove(topic,purge && !!linked.length); }
    catch (e) { fail(errorText(e)); wait(false); }
  }
  return <Modal title={plan ? '删除这份构思？' : '删除这条积累话题？'} width={470}
    initialFocus="[data-cancel]" onClose={() => { if (!pending) onClose(); }}>
    <div className="modal-body ink-flow studio-delete">
      <strong>{topic.title}</strong>
      <p>将删除 {topic.turns.length} 轮对话、{topic.ideas.length} 条想法、历史版本和本机草稿。{plan && '包含全部讨论分支。'}删除后无法撤销。</p>
      {topic.planId && <p>关联的手写构思会保留。</p>}
      {!!linked.length && <>
        <p>以下内容引用了它，默认保留摘录。</p>
        <ul>{linked.map(t => <li key={t.id}>{t.purpose === 'plan' ? '构思' : '积累'} · {t.title}</li>)}</ul>
        <label className="choice"><input type="checkbox" disabled={pending} checked={purge} onChange={e => clear(e.target.checked)} />同时清理关联摘录、衍生回复和自动整理</label>
      </>}
      <p className="meta">启用同步后，删除会同步到其他设备。已有备份、导出和独立改写会保留。</p>
      {error && <p role="alert" className="field-error">删除未完成。{error}</p>}
    </div>
    <div className="modal-actions">
      <button data-cancel className="btn" disabled={pending} onClick={onClose}>取消</button>
      <button className="btn studio-delete-confirm" disabled={pending} onClick={() => void confirm()}>
        {pending ? '正在删除…' : error ? '重试删除' : purge && linked.length ? '删除并清理摘录' : '确认删除'}
      </button>
    </div>
  </Modal>;
}

export function TopicSettings({ topic, edit, onDelete, onClose }: {
  topic: Topic; edit: (action: TopicAction) => Promise<boolean>; onDelete: () => void; onClose: () => void;
}) {
  const [title, name] = useState(topic.title);
  const [question, note] = useState(topic.question);
  const memory = useMemory().data;
  const [enabled, enable] = useState(memory?.enabled ?? false);
  const [home, remind] = useState(memory?.home ?? false);
  const [allowed, allow] = useState(memory?.allowed.includes(topic.id) ?? false);
  const [error, fail] = useState('');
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
        <button className="btn-text btn-text-danger" onClick={onDelete}>{topic.purpose === 'plan' ? '删除构思…' : '删除话题…'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>;
}
