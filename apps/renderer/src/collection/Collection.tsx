import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CONNECTIONS, EXPERIMENTS, REFLECTION_KINDS, REFLECTION_ORIGINS, STANCES, type Material, type Reflection, type ReflectionDetail } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { openCreateExercise } from '../practice/start';
import { useUi, type View } from '../store';
import { Conversation } from './Conversation';
import { Capture, ReflectionEditor, refreshCollection } from './Editor';
import { keyOf, MaterialCard, MaterialPicker } from './Materials';
import '../styles/collection.css';

const listQuery = { queryKey: ['reflections'], queryFn: () => api.listReflections(), staleTime: 0 };
const time = (item: Reflection) => new Date(item.updatedAt).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const meta = (item: Reflection) => [REFLECTION_KINDS[item.kind], REFLECTION_ORIGINS[item.origin], STANCES[item.stance]].join(' · ');

export function RecentThoughts() {
  const notes = useQuery({ queryKey: ['reflections', 'recent'], queryFn: () => api.listReflections(3), staleTime: 0 });
  const setView = useUi(state => state.setView);
  return <section className="panel">
    <div className="panel-head">我的积累<button className="btn-text" onClick={() => setView({ kind: 'collection' })}>全部积累</button></div>
    {notes.isError && <button className="desk-row" onClick={() => void notes.refetch()}>读取失败，重试</button>}
    {notes.data?.map(item => <button key={item.id} className="desk-row" onClick={() => setView({ kind: 'collection', id: item.id })}>
      <span>{item.title}</span><span className="meta">{meta(item)} · {relativeTime(item.updatedAt)}</span>
    </button>)}
    {notes.data && !notes.data.length && <div className="desk-block"><h3>今天有什么细节让你停了一下？</h3><p className="meta">记下观察、对话或疑问，以后再和书里的故事对照。</p></div>}
  </section>;
}

function Notebook() {
  const notes = useQuery(listQuery);
  const methods = useQuery({ queryKey: ['methods', 'collection'], queryFn: () => api.listMethods({}), staleTime: 0 });
  const setView = useUi(state => state.setView);
  const [filter, choose] = useState('');
  const [q, search] = useState('');
  const [stance, setStance] = useState('');
  const [picker, pick] = useState(false);
  const [sources, setSources] = useState<Material[]>();
  const terms = q.trim().toLowerCase().split(/\s+/);
  const match = (parts: string[]) => terms.every(term => parts.join(' ').toLowerCase().includes(term));
  const items = (notes.data ?? []).filter(note => (!filter || note.kind === filter) && (!stance || note.stance === stance) &&
    match([note.title, note.body, note.exception, note.application, meta(note), ...note.tags, ...note.connections.flatMap(link => [link.title, link.attribution, link.excerpt])]));
  const writings = filter || stance ? [] : (methods.data ?? []).filter(m => match([m.name, m.claim, m.explanation, m.appliesWhen, m.notWhen]));
  return <div className="page notebook">
    <div className="page-heading"><div><h1>我的积累</h1><p>记录生活里的细节，拿书里的读法和自己的经历相互印证。</p></div>
      <button className="btn" onClick={() => pick(true)}>对照材料</button>
      <Capture label="记一笔" className="btn btn-primary" />
    </div>
    <section className="panel ink-section ink-flow">
      <div className="ink-search">
        <div className="ink-actions">{Object.entries({ '': '全部', ...REFLECTION_KINDS }).map(([key, label]) =>
          <button key={key} className="quick-chip" aria-pressed={filter === key} onClick={() => choose(key)}>{label}</button>)}
          <button className="quick-chip" onClick={() => setView({ kind: 'method' })}>方法</button>
        </div>
        <select className="select" value={stance} aria-label="按态度筛选" onChange={e => setStance(e.target.value)}>
          <option value="">全部态度</option>{Object.entries(STANCES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <input type="search" className="input" aria-label="搜索积累" value={q} placeholder="搜索想法、标签、书名或关联的摘录" onChange={e => search(e.target.value)} />
      {(notes.isError || methods.isError) && <button className="btn" onClick={() => { void notes.refetch(); void methods.refetch(); }}>部分积累读取失败，重试</button>}
      {(notes.isLoading || methods.isLoading) && <div className="skeleton" style={{ height: 90 }} />}
      {notes.data && methods.data && !items.length && !writings.length && <div className="empty">
        {q || filter || stance ? <><h2>没有符合条件的积累</h2><button className="btn" onClick={() => { search(''); choose(''); setStance(''); }}>清除筛选</button></> :
          <><h2>还没有记录</h2><p>先写一句亲历的事，或选取原文、拆书卡片和练习复盘，写下自己的理解。</p><Capture label="写下第一条观察" className="btn" /></>}
      </div>}
      <div className="ink-grid">
        {items.map(item => <button className="ink-tile" key={item.id} onClick={() => setView({ kind: 'collection', id: item.id })}>
          <span className="meta">{meta(item)}</span><strong>{item.title}</strong><span>{item.body || item.exception || item.application}</span>
          <small className="meta">{[...item.tags, item.connections.length ? item.connections.length + ' 条材料' : '', item.revision > 1 ? '第 ' + item.revision + ' 版' : '', relativeTime(item.updatedAt)].filter(Boolean).join(' · ')}</small>
        </button>)}
        {writings.map(item => <button className="ink-tile" key={item.id} onClick={() => setView({ kind: 'method', methodId: item.id })}>
          <span className="meta">方法 · {item.source.label}</span><strong>{item.name}</strong><span>{item.claim}</span><small className="meta">{item.caseCount} 个案例 · {relativeTime(item.updatedAt)}</small>
        </button>)}
      </div>
    </section>
    {picker && <MaterialPicker current={[]} onClose={() => pick(false)} onPick={items => { pick(false); setSources(items); }} />}
    {sources && <ReflectionEditor initial={sources} onClose={() => setSources(undefined)} />}
  </div>;
}

function NoteText({ note }: { note: Reflection }) {
  return <div className="ink-flow ink-copy">
    <span className="meta">{meta(note)} · 第 {note.revision} 版 · {time(note)}</span>
    {note.body && <p>{note.body}</p>}
    {note.exception && <div><h3>疑问与例外</h3><p>{note.exception}</p></div>}
    {note.application && <div><h3>用在我的故事里</h3><p>{note.application}</p></div>}
    {note.change && <div><h3>为什么改</h3><p>{note.change}</p></div>}
    {note.tags.length > 0 && <span className="meta">{note.tags.join(' · ')}</span>}
  </div>;
}

function Detail({ data, back }: { data: ReflectionDetail; back?: View }) {
  const { current: note, history, related } = data;
  const [editing, edit] = useState(false);
  const [deleting, confirm] = useState(false);
  const [prior, setPrior] = useState<number>();
  const [experiment, choose] = useState<keyof typeof EXPERIMENTS>(note.kind === 'question' ? 'theme' : note.connections.length > 1 ? 'combine' : 'humanity');
  const [error, setError] = useState('');
  const setView = useUi(state => state.setView);
  const old = history.find(record => record.revision === prior);
  const goList = () => setView({ kind: 'collection' });
  async function remove() {
    try { await api.deleteReflection(note); refreshCollection(); goList(); }
    catch (e) { setError(errorText(e)); }
  }
  return <div className="page notebook">
    <div className="page-heading"><div>
      <div className="ink-actions"><button className="btn-text" onClick={goList}>‹ 全部积累</button>{back && <button className="btn-text" onClick={() => setView(back)}>返回上一步</button>}</div>
      <h1>{note.title}</h1></div>
      <button className="btn" onClick={() => confirm(true)}>删除</button><button className="btn btn-primary" onClick={() => edit(true)}>修订想法</button>
    </div>
    <div className="ink-columns">
      <div className="ink-flow">
        <section className="panel ink-section ink-flow">
          <div className="ink-search"><h2>我的记录</h2>
            {history.length > 0 && <select className="select" aria-label="和过去对照" value={prior ?? ''} onChange={e => setPrior(Number(e.target.value))}>
              <option value="">和过去对照</option>{history.map(item => <option key={item.revision} value={item.revision}>第 {item.revision} 版 · {time(item)}</option>)}
            </select>}
          </div>
          <div className={old ? 'ink-compare' : ''}>
            {old && <div className="source-piece"><strong>{old.title}</strong><NoteText note={old} />{old.connections.map(link => <p key={keyOf(link)}>{CONNECTIONS[link.relation]} · {link.title}</p>)}</div>}
            <NoteText note={note} />
          </div>
        </section>
        <section className="panel ink-section ink-flow">
          <div className="ink-search"><h2>关联与对照</h2><button className="btn-text" onClick={() => edit(true)}>编辑关联</button></div>
          {!note.connections.length && !related.length && <p className="meta">找一段支持你的原文，或一件恰好相反的事。</p>}
          <div className="ink-compare">
            {note.connections.map((item, index) => <MaterialCard key={keyOf(item)} item={item} live={data.sources[index]}><span className="user-pill">{CONNECTIONS[item.relation]}</span></MaterialCard>)}
            {related.map(item => <MaterialCard item={item} key={'back-' + item.id}><span className="meta">引用了这条记录</span></MaterialCard>)}
          </div>
        </section>
        <section className="panel ink-section ink-flow">
          <div className="ink-search"><h2>创作实验</h2>
            <select className="select" aria-label="实验方向" value={experiment} onChange={e => choose(e.target.value as keyof typeof EXPERIMENTS)}>
              {Object.entries(EXPERIMENTS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
          <p>{EXPERIMENTS[experiment][1]}</p>
          <div className="ink-actions">
            <button className="btn btn-primary" onClick={() => openCreateExercise({ sourceKind: 'lens', sourceId: experiment, reflectionId: note.id })}>用它练习</button>
            <button className="btn" onClick={() => setView({ kind: 'plan', reflectionId: note.id })}>带入构思</button>
          </div>
        </section>
      </div>
      <Conversation key={note.revision} data={data} onRevise={() => edit(true)} />
    </div>
    {editing && <ReflectionEditor base={note} onClose={() => edit(false)} />}
    {deleting && <Modal title="删除这条积累？" onClose={() => confirm(false)}>
      <div className="modal-body"><p>所有旧版与讨论将被删除。其他记录、练习和构思中已引用的摘录仍会保留。</p>{error && <p role="alert">{error}</p>}</div>
      <div className="modal-actions"><button className="btn" onClick={() => confirm(false)}>取消</button><button className="btn" onClick={() => void remove()}>确认删除</button></div>
    </Modal>}
  </div>;
}

export function Collection({ id, back }: { id?: string; back?: View }) {
  const query = useQuery({ queryKey: ['reflection', id], queryFn: () => api.reflection(id!), enabled: !!id, staleTime: 0 });
  const setView = useUi(state => state.setView);
  useEffect(() => { useUi.getState().setStatus({ left: '个人积累 · 本地工作区' }); }, [id]);
  if (!id) return <Notebook />;
  if (query.isError) return <div className="page"><div className="empty"><p role="alert">{errorText(query.error)}</p><div className="ink-actions"><button className="btn" onClick={() => setView({ kind: 'collection' })}>全部积累</button><button className="btn" onClick={() => void query.refetch()}>重试</button></div></div></div>;
  return query.data ? <Detail key={id} data={query.data} back={back} /> : <div className="skeleton" style={{ height: 120 }} />;
}
