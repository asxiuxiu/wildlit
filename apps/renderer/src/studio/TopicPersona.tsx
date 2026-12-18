import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CHAT_PERSONAS, PERSONA_EXAMPLE, type ChatPersona, type TopicPersonas } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { readLocal, storeLocal } from './topics';

export function useTopicPersonas(base: string, workspace: string) {
  const client = useQueryClient();
  const queryKey = ['topic-personas',workspace];
  const library = useQuery({ queryKey,queryFn:api.topicPersonas,staleTime:0 });
  const [selected, select] = useState(() => readLocal(base + ':persona') || 'mochi');
  const [unsaved, warn] = useState(false);
  const builtin = CHAT_PERSONAS.find(p => p.id === selected);
  const current = builtin ?? library.data?.items.find(p => p.id === selected);
  const request = builtin ? { id:builtin.id } : current && library.data ? { id:current.id,revision:library.data.revision } : undefined;
  function choose(id: string) {
    select(id);
    warn(!storeLocal(base + ':persona',id));
  }
  function saved(nextBase: string) {
    if (base === nextBase) return;
    const ok = storeLocal(nextBase + ':persona',selected);
    warn(!ok);
    if (ok) storeLocal(base + ':persona','');
  }
  async function save(input: TopicPersonas) {
    const data = await api.saveTopicPersonas(input);
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey,data);
  }
  return { library,current,request,custom:!!current && !builtin,unsaved,choose,saved,save };
}

export type TopicPersonaState = ReturnType<typeof useTopicPersonas>;

const drawings: Record<string,string> = {
  mochi:'M5 18c-2-1-3-3-3-6a10 9 0 1 1 7 8l-5 1z M8 11v1m8-1v1m-6 3q2 2 4 0',
  cat:'M4 10 3 3l6 3a11 11 0 0 1 6 0l6-3-1 7q5 11-8 11T4 10 M8 12v1m8-1v1m-5 3h2',
  projectionist:'M3 6h12v12H3z M15 10l6-3v10l-6-3z M6 9h2',
  repair:'M21 6l-4 4-3-3 4-4a6 6 0 0 0-8 7L3 17a2.8 2.8 0 0 0 4 4l7-7a6 6 0 0 0 7-8z',
  comedian:'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4m-4 0h8',
  editor:'M4 15 16 3q1-1 2 0l3 3q1 1 0 2L9 20l-6 1z M14 5l5 5m-6 11h8',
};

function PersonaIcon({ id }: { id:string }) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={drawings[id] ?? 'M7 7a5 5 0 1 0 10 0 5 5 0 1 0-10 0 M3 21a9 7 0 0 1 18 0'}/>
  </svg>;
}

export function TopicPersona({ state,busy,focus }: { state:TopicPersonaState; busy:boolean; focus:() => void }) {
  const { library,current } = state;
  const [open, show] = useState(false);
  const [draft, write] = useState<ChatPersona>();
  const [original, remember] = useState<ChatPersona>();
  const [removing, confirm] = useState(false);
  const [saving, wait] = useState(false);
  const [error, fail] = useState('');
  const styleField = useRef<HTMLTextAreaElement>(null);
  function edit(item?: ChatPersona) {
    remember(item);
    write(item ?? { id:crypto.randomUUID(),name:'',style:'',sample:'' });
    fail('');
  }
  function close() {
    if (saving) return;
    if (removing) confirm(false);
    else if (draft) write(undefined);
    else show(false);
    fail('');
  }
  function pick(id: string) {
    state.choose(id);
    show(false);
    requestAnimationFrame(focus);
  }
  async function save() {
    const data = library.data;
    if (!data || !draft || saving) return;
    const other = data.items.filter(p => p.id !== draft.id);
    if (original && JSON.stringify(original) !== JSON.stringify(data.items.find(p => p.id === original.id))) {
      fail('原角色已变动，请复制你的修改，返回后重新编辑。');
      return;
    }
    if (!removing && [...CHAT_PERSONAS,...other].some(p => p.name.toLowerCase() === draft.name.trim().toLowerCase())) {
      fail('这个名字已经有人用了，换一个试试。');
      return;
    }
    wait(true);
    fail('');
    try {
      await state.save({ revision:data.revision,items:removing ? other : [draft,...other] });
      write(undefined);
      confirm(false);
      if (!removing) pick(draft.id);
      else if (draft.id === current?.id) state.choose('mochi');
    } catch (e) {
      fail(errorText(e));
      void library.refetch();
    } finally { wait(false); }
  }
  const full = (library.data?.items.length ?? 0) >= 100;
  const canBorrow = draft && ((!draft.style && !draft.sample) || CHAT_PERSONAS.some(t => t.style === draft.style && t.sample === draft.sample));
  const status = library.isError ? <p role="alert">未能读取自定义角色，仍可选内置角色。<button className="btn-text" onClick={() => void library.refetch()}>重试</button></p>
    : library.isPending ? <p>正在读取本机角色…</p> : full ? <p>已有 100 个自定义角色，删除一个后可继续添加。</p> : null;
  function card(p: ChatPersona, tagline?: string) {
    return <article key={p.id} className="persona-card">
      <button aria-label={'使用' + p.name} aria-pressed={p.id === current?.id} onClick={() => pick(p.id)}>
        <b><PersonaIcon id={p.id}/><span>{p.name}</span></b>
        <span>{tagline ?? p.style}</span>
        {p.sample && <q>{p.sample}</q>}
      </button>
      {!tagline && <button className="btn-text" aria-label={'编辑' + p.name} onClick={() => edit(p)}>编辑</button>}
    </article>;
  }
  return <>
    <button className="studio-persona" aria-label="切换对话角色" aria-haspopup="dialog" disabled={busy} onClick={() => show(true)}
      title={'切换对话角色 · ' + (current?.name ?? '请重新选择')}>
      <PersonaIcon id={current?.id ?? ''}/>
      <span>{current?.name ?? (library.isPending ? '读取中…' : '选择角色')}</span>
    </button>
    {open && !draft && <Modal title="选择对话角色" width={724} onClose={close} initialFocus="[aria-pressed=true]">
      <div className="modal-body ink-flow">
        <div className="persona-example"><span className="meta">同一句话，听听他们怎么接</span><p>“{PERSONA_EXAMPLE}”</p></div>
        <div className="persona-grid">{CHAT_PERSONAS.map(p => card(p,p.tagline))}</div>
        {status}
        {!!library.data?.items.length && <><b>我的角色</b><div className="persona-grid">{library.data.items.map(p => card(p))}</div></>}
      </div>
      <div className="modal-actions persona-actions">
        <span className="meta">只切换当前话题，保留聊天记录</span>
        <button className="btn" onClick={close}>取消</button>
        <button className="btn btn-primary" disabled={!library.data || full} onClick={() => edit()}>＋ 新建角色</button>
      </div>
    </Modal>}
    {draft && !removing && <Modal title={original ? '编辑角色' : '新建角色'} onClose={close} initialFocus="input">
      <div className="modal-body ink-flow persona-form">
        <label>角色名<input className="input" maxLength={24} placeholder="比如，小潮" value={draft.name} onChange={e => write({ ...draft,name:e.target.value })}/></label>
        {!original && <div className="ink-actions"><span className="meta">借用一个设定</span>
          {CHAT_PERSONAS.map(p => <button key={p.id} className="btn-text"
            disabled={!canBorrow}
            onClick={() => { write({ ...draft,style:p.style,sample:p.sample }); styleField.current?.focus(); }}>{p.name}</button>)}
        </div>}
        <label>性格与说话方式<textarea className="textarea" ref={styleField} rows={5} maxLength={1200} value={draft.style}
          placeholder="他会先注意到什么？比如，电台体育解说，喜欢把小事说成赛事快讯，三言两语就有临场感。"
          onChange={e => write({ ...draft,style:e.target.value })}/></label>
        <label>试着替角色接一句（选填）<span className="meta">“{PERSONA_EXAMPLE}”</span>
          <textarea className="textarea" rows={2} maxLength={240} aria-label="语气示例" value={draft.sample}
            placeholder="这位老将经历了整整四十五分钟的水下拉练，依然没有退场！" onChange={e => write({ ...draft,sample:e.target.value })}/></label>
        <p>设定保存在本机。使用时会随对话发给所选模型，请勿填入敏感信息。{original && '修改会用于所有选了这个角色的话题。'}</p>
      </div>
      {error && <div role="alert" className="field-error persona-error">{error}</div>}
      <div className="modal-actions persona-actions">
        {original && <button className="btn btn-danger" disabled={saving} onClick={() => { fail(''); confirm(true); }}>删除角色</button>}
        <button className="btn" disabled={saving} onClick={close}>返回</button>
        <button className="btn btn-primary" disabled={saving || !draft.name.trim() || !draft.style.trim()} onClick={() => void save()}>{saving ? '正在保存…' : '保存并使用'}</button>
      </div>
    </Modal>}
    {original && removing && <Modal title="删除角色" onClose={close}>
      <div className="modal-body ink-flow"><p>从本机删除「{original.name}」的设定？以前的回复和署名都会保留。{current?.id === original.id && '当前话题会切回墨团。'}</p>
        {error && <div role="alert" className="field-error">{error}</div>}</div>
      <div className="modal-actions"><button className="btn" disabled={saving} onClick={close}>取消</button>
        <button className="btn btn-danger" disabled={saving} onClick={() => void save()}>确认删除</button></div>
    </Modal>}
  </>;
}
