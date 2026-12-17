import { useState } from 'react';
import { CONNECTIONS, REFLECTION_KINDS, REFLECTION_ORIGINS, STANCES, type Connection, type Material, type MaterialKind, type PassageInput, type Reflection, type ReflectionInput } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi } from '../store';
import { keyOf, MaterialCard, MaterialPicker } from './Materials';

export function refreshCollection() {
  for (const key of ['reflections', 'reflection', 'materials', 'material-status', 'records', 'inspiration']) void queryClient.invalidateQueries({ queryKey: [key] });
}

export function Capture({ kind, id, passage, label = '记入积累', className = 'btn-text', initial, nodeIds }: {
  kind?: MaterialKind; id?: string; passage?: PassageInput; label?: string; className?: string; initial?: Material[]; nodeIds?: string[];
}) {
  const [items, setItems] = useState<Material[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function begin() {
    useUi.getState().dismissToast();
    setBusy(true);
    setError('');
    try {
      if (passage && passage.quote.length > 1200) throw new Error('请选择 1200 字以内的一段原文。');
      if (nodeIds && nodeIds.length > 16) throw new Error('一次最多选择 16 张卡片。');
      setItems(nodeIds ? await Promise.all(nodeIds.map(key => api.material('node', key))) : passage ? [(await api.passage(passage)).material] : kind && id ? [await api.material(kind, id)] : initial ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : '未能读取来源，请重试。'); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={className} disabled={busy} onClick={() => void begin()}>{busy ? '读取中…' : label}</button>
    {error && <span className="field-error" role="alert">{error}</span>}
    {items && <ReflectionEditor initial={items} onClose={() => setItems(undefined)} />}
  </>;
}

function empty(items: Material[]): ReflectionInput {
  const first = items[0];
  return {
    kind: first?.kind === 'passage' || !first ? 'material' : 'insight',
    origin: first?.kind === 'review' ? 'review' : !first ? 'life' : ['node', 'passage', 'conclusion'].includes(first.kind) ? 'reading' : 'thought',
    title: '', body: '', exception: '', application: '', stance: 'open', change: '', tags: [],
    connections: items.map(item => ({ ...item, relation: 'related' })),
  };
}

export function ReflectionEditor({ base: incoming, initial = [], onClose }: { base?: Reflection; initial?: Material[]; onClose: () => void }) {
  const [base] = useState(incoming);
  const [draft, setDraft] = useState<ReflectionInput>(() => {
    if (!base) return empty(initial);
    const { kind, origin, title, body, exception, application, stance, tags, connections } = base;
    return { kind, origin, title, body, exception, application, stance, tags, connections, change: '' };
  });
  const [tags, setTags] = useState(draft.tags.join('、'));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState('');
  const ui = useUi.getState();
  const patch = (data: Partial<ReflectionInput>) => { setDraft({ ...draft, ...data }); setDirty(true); };
  const close = () => { if (!busy) { if (dirty && !discard) setDiscard(true); else onClose(); } };
  const save = async () => {
    if (busy || !draft.title.trim()) return;
    const list = [...new Set(tags.split(/[，,、\s]+/u).filter(Boolean))];
    if (list.length > 12 || list.some(tag => tag.length > 24)) { setError('最多 12 个标签，每个不超过 24 字。'); return; }
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveReflection({ ...draft, tags: list }, base);
      if (base) ui.showToast({ message: '已保存第 ' + saved.revision + ' 版' });
      refreshCollection();
      onClose();
      if (!base) {
        const back = ui.view;
        if (back.kind !== 'collection') ui.showToast({ message: '已记入积累', action: { label: '查看', run: () => ui.setView({ kind: 'collection', id: saved.id, back }) } });
        if (back.kind === 'collection') ui.setView({ kind: 'collection', id: saved.id, back });
      }
    } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return <>
    <Modal title={base ? '重新想一想 · 保留旧版' : '记一笔'} width={680} initialFocus="#note-title" onClose={close}>
      <div className="modal-body ink-flow">
        {!base && draft.connections.length <= 5 && <div className="ink-actions">
          {(['collect','plan'] as const).map(purpose => <button type="button" className="btn-text" key={purpose} onClick={() => {
            onClose();
            ui.setView({ kind: 'studio', purpose, sources: draft.connections, initial: [draft.title,draft.body].filter(Boolean).join('\n'), back: ui.view });
          }}>{purpose === 'collect' ? '带着摘录聊聊' : '带入构思讨论'}</button>)}
        </div>}
        <label className="form-field"><span>{draft.kind === 'question' ? '我想追问的问题' : '一句话记下来'}</span>
          <input id="note-title" className="input" maxLength={80} value={draft.title} onChange={e => patch({ title: e.target.value })} placeholder="可以只写这一句，其余以后再补" /></label>
        <div className="ink-selects">
          <label className="form-field">收在哪里<select className="select" value={draft.kind} onChange={e => patch({ kind: e.target.value as ReflectionInput['kind'] })}>
            {Object.entries(REFLECTION_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="form-field">来自<select className="select" value={draft.origin} onChange={e => patch({ origin: e.target.value as ReflectionInput['origin'] })}>
            {Object.entries(REFLECTION_ORIGINS).filter(([key]) => key !== 'review' || base?.origin === 'review').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="form-field">我现在的态度<select className="select" value={draft.stance} onChange={e => patch({ stance: e.target.value as ReflectionInput['stance'] })}>
            {Object.entries(STANCES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        {!!draft.connections.length && <div className="ink-compare">
          {draft.connections.map((item, i) => <MaterialCard item={item} key={keyOf(item)} onRemove={() => patch({ connections: draft.connections.filter(other => other !== item) })}>
            <select className="select" aria-label={'关联方式 · ' + item.title} value={item.relation} onChange={e => patch({ connections: draft.connections.map((other, j) => i === j ? { ...item, relation: e.target.value as Connection['relation'] } : other) })}>
              {Object.entries(CONNECTIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </MaterialCard>)}
        </div>}
        <div className="ink-actions"><button type="button" className="btn-text" disabled={draft.connections.length >= 16} onClick={() => setPicking(true)}>关联材料 · {draft.connections.length}/16</button><span className="meta">可以把不同书里的读法和亲身经历放在一起。</span></div>
        <label className="form-field">我的观察与想法<textarea className="textarea" rows={4} maxLength={6000} value={draft.body} onChange={e => patch({ body: e.target.value })} placeholder="我看见了什么？哪些是我自己的推测？" /></label>
        <label className="form-field">疑问与例外<textarea className="textarea" rows={2} maxLength={2000} value={draft.exception} onChange={e => patch({ exception: e.target.value })} placeholder="换个处境，谁会有理由不同意我？" /></label>
        <label className="form-field">用在我的故事里<textarea className="textarea" rows={2} maxLength={2000} value={draft.application} onChange={e => patch({ application: e.target.value })} placeholder="要保留哪种矛盾？新规则会让谁付出代价？" /></label>
        {base && <label className="form-field">这次为什么改<textarea className="textarea" rows={2} maxLength={500} value={draft.change} onChange={e => patch({ change: e.target.value })} placeholder="什么让我动摇，或更确信了？" /></label>}
        <label className="form-field">标签<input className="input" value={tags} onChange={e => { setTags(e.target.value); setDirty(true); }} placeholder="用空格或顿号分开，如 身份、亲情" /></label>
        <p className="meta">保存不调用模型。开启同步后，记录和关联摘录会随跨书数据同步。完整工作区导出包含个人积累。</p>
      </div>
      {error && <p className="hint-bar" role="alert">{error}</p>}
      <div className="modal-actions">
        {discard ? <><span>放弃未保存的修改？</span><button className="btn" onClick={onClose}>放弃</button><button className="btn btn-primary" onClick={() => setDiscard(false)}>继续编辑</button></> :
          <><button className="btn" disabled={busy} onClick={close}>取消</button><button className="btn btn-primary" disabled={busy || !draft.title.trim() || (!!base && !dirty)} onClick={() => void save()}>{busy ? '保存中…' : base ? '保存新版本' : '保存记录'}</button></>}
      </div>
    </Modal>
    {picking && <MaterialPicker current={draft.connections} exclude={base?.id} onClose={() => setPicking(false)} onPick={items => {
      patch({ connections: [...draft.connections, ...items.map(item => ({ ...item, relation: 'related' as const }))] }); setPicking(false);
    }} />}
  </>;
}
