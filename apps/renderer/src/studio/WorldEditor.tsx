import { useRef, useState } from 'react';
import { WORK_KINDS, type Idea, type Topic, type WorkKind } from '@inkframe/shared';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { modifier } from '../lib/shortcut';
import { Modal } from '../components/Modal';
import { Icon } from '../workbench/Icon';
import type { Direction } from '../store';
import { medium, workKind } from './brief';
import { install, readLocal, storeLocal } from './topics';
import { formatNote, parseNote, sheets, type Fields, type Sheet } from './worldFields';

const shared = (Object.keys(WORK_KINDS) as WorkKind[]).filter(k => medium(k) === 'world');

export function NoteFields({ sheet, values, change, disabled }: {
  sheet:Sheet; values:Fields; change:(values:Fields) => void; disabled:boolean;
}) {
  return <div className="world-fields">
    {sheet.fields.map(([label,hint,rows]) => <label key={label} className={rows ? 'world-wide' : ''}>
      <span>{label}</span>
      <textarea className="textarea" rows={rows ?? 1} maxLength={6000} disabled={disabled} placeholder={hint}
        value={values[label] ?? ''} onChange={e => change({ ...values,[label]:e.currentTarget.value })} />
    </label>)}
  </div>;
}

interface Props {
  topic:Topic;
  branch:string;
  path:string;
  direction:Direction;
  selected:Idea[];
  source:boolean;
  setSource:(value:boolean) => void;
  saved:(item:Idea) => void;
  saving:boolean;
  save:(value:boolean) => void;
  warn:(value:boolean) => void;
  unsaved:boolean;
}

function restore(sheet:Sheet, direction:Direction, key:string) {
  const body = readLocal(key);
  const { template,values } = parseNote(direction,body);
  if (template === sheet.name) return values;
  return { [sheet.fields[0]![0]]:body };
}

export function WorldEditor({ topic,branch,path,direction,selected,source,setSource,saved,saving,save,warn,unsaved }: Props) {
  const choices = sheets[direction];
  const key = path+direction;
  const [sheet, choose] = useState(() => {
    const savedName = readLocal(key+':template');
    if (direction === 'world' && !savedName && readLocal(path+'kind') === 'person' && !readLocal(key)) return choices[1]!;
    return choices.find(s => s.name === savedName) ?? choices[0]!;
  });
  // 延续第一版单段草稿的键，各类表单可以分别暂存。
  const draftKey = (s:Sheet) => choices[0] === s ? key : key+':'+s.name;
  const [values, write] = useState(() => restore(sheet,direction,draftKey(sheet)));
  const [kind, setKind] = useState<WorkKind>(() => sheet.name === '人物' ? 'person' : shared.find(k => k === readLocal(path+'kind')) ?? 'intent');
  const [error, fail] = useState('');
  const [recorded, confirm] = useState(false);
  const [linked, depend] = useState('');
  const attempt = useRef<{ key:string; turnId:string } | undefined>(undefined);
  const editor = useRef<HTMLFormElement>(null);
  const parents = selected.filter(i => i.state === 'decided');
  const parentIds = parents.map(i => i.id).join(',');
  const link = !!linked && linked === parentIds;
  const text = formatNote(sheet,values);
  const tooMany = (source ? selected.length : link ? parents.length : 0) > 24;
  const ready = !saving && !tooMany && text.length <= 6000 && Object.values(values).some(value => !!value.trim());
  function change(next:Fields) {
    write(next);
    confirm(false);
    warn(!storeLocal(draftKey(sheet),formatNote(sheet,next)));
  }
  function switchSheet(next:Sheet) {
    if (sheet === next) return;
    choose(next); storeLocal(key+':template',next.name);
    write(restore(next,direction,draftKey(next))); fail(''); confirm(false);
  }
  async function add() {
    if (!ready) return;
    save(true);
    fail('');
    try {
      const entry = {
        kind:direction === 'world' ? kind : workKind(direction),
        dependsOn:link ? parents.map(i => i.id) : [],
        fromIdeas:source ? selected.map(i => i.id) : [],
      };
      const identity = JSON.stringify([entry,text]);
      if (attempt.current?.key !== identity) attempt.current = { key:identity,turnId:crypto.randomUUID() };
      const turnId = attempt.current.turnId;
      const updated = await api.startTurn({
        id:topic.id, planId:topic.planId, purpose:'plan', revision:topic.revision, turnId, branch,
        message:text, chat:false, mode:'follow', organize:false, only:true, sources:[], exclude:[], note:entry,
      });
      install(updated);
      const item = updated.ideas.find(i => i.batch === turnId);
      if (item) saved(item);
      attempt.current = undefined;
      write({});
      depend('');
      confirm(true);
      warn(false);
      if (!storeLocal(draftKey(sheet),'')) fail('已保存，但暂存草稿未清空，请勿重复添加。');
      requestAnimationFrame(() => editor.current?.querySelector('textarea')?.focus({ preventScroll:true }));
    } catch (e) { fail(errorText(e)); }
    finally { save(false); }
  }
  return <form ref={editor} className="world-editor" onSubmit={event => { event.preventDefault(); void add(); }}
    onKeyDown={e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.repeat && !e.nativeEvent.isComposing) {
        e.preventDefault(); void add();
      }
    }}>
    <div className="world-line">
      <h2>{({ world:'补充设定',novel:'情节构思',image:'画面构思',video:'补充镜头',game:'游戏设计' })[direction]}</h2>
      {direction === 'world' ? <select className="select" aria-label="设定类型" value={kind} disabled={saving || unsaved}
        onChange={e => {
          setKind(e.target.value as WorkKind); storeLocal(path+'kind',e.target.value);
          switchSheet(choices[e.target.value === 'person' ? 1 : 0]!);
        }}>
        {shared.map(k => <option key={k} value={k}>{WORK_KINDS[k]}</option>)}
      </select> : choices.length>1 && <div className="world-toggle" role="group" aria-label="笔记类型">
        {choices.map(item => <button type="button" key={item.name} aria-pressed={sheet === item} disabled={saving || unsaved}
          onClick={() => switchSheet(item)}>{item.name}</button>)}
      </div>}
    </div>
    <NoteFields {...{ sheet,values,change }} disabled={saving} />
    {!!selected.length && <div className="world-choices">
      <label><input type="checkbox" disabled={saving} checked={source}
        onChange={e => setSource(e.target.checked)} /> 记录选中的 {selected.length} 条来源</label>
      {!!parents.length && <label><input type="checkbox" disabled={saving} checked={link}
        onChange={e => depend(e.target.checked ? parentIds : '')} /> 依赖选中的 {parents.length} 条已定设定，改动时提醒复核</label>}
    </div>}
    {tooMany && <p role="alert">一次最多关联 24 条材料。</p>}
    {text.length>6000 && <p role="alert">包含字段名共 {text.length} 字，最多 6000 字。请分成几条保存。</p>}
    {error && <p role="alert">{error}</p>}
    {unsaved && <p role="alert">本机暂存失败。请先保存到构思稿，或复制后清空输入框。</p>}
    <div className="world-line">
      <span className="meta">{recorded ? <span role="status" className="status-text">已留到构思稿</span> :
        text && !unsaved ? '草稿已暂存' : '选填，先记下有把握的部分'}{text.length > 4000 && ' · '+text.length+' / 6000'}</span>
      <button className="btn btn-primary" type="submit" title={modifier + '+Enter'} disabled={!ready}>
        <Icon name="plus" />{saving ? '保存中…' : '加入构思稿'}
      </button>
    </div>
  </form>;
}

export function EditNote({ topic, item, items, close }: { topic:Topic; item:Idea; items:Idea[]; close:() => void }) {
  const [initial] = useState(() => ({ ...parseNote(medium(item.kind),item.body), body:item.body }));
  const [values, change] = useState(initial.values);
  const [saving, save] = useState(false);
  const [error, fail] = useState('');
  const body = formatNote(initial.sheet,values);
  const stale = item.body !== initial.body || !items.includes(item) || item.check;
  const deps = topic.ties.filter(t => t.accepted && ((t.type === 'depends' && t.to === item.id) || (t.type === 'causes' && t.from === item.id)));
  async function revise() {
    if (stale || saving) return;
    save(true); fail('');
    try {
      install(await api.changeTopic(topic,{ op:'change',id:item.id,body }));
      close();
    } catch (e) { fail(errorText(e)); save(false); }
  }
  return <Modal title="修改笔记" initialFocus="textarea" width={620} onClose={() => { if (!saving) close(); }}>
    <div className="modal-body ink-flow world-edit">
      {item.origin === 'ai' && <p className="meta">这条材料最初由 AI 提出。修改后仍会保留这项来源。</p>}
      <NoteFields sheet={initial.sheet} values={values} change={change} disabled={saving} />
      {item.state === 'decided' && <p>这条内容已定。{deps.length ? '保存后，依赖它的设计会提示复核。' : '保存后将更新所有方向共用的内容。'}</p>}
      {body.length>6000 && <p role="alert">包含字段名共 {body.length} 字，请精简至 6000 字内。</p>}
      {stale && <p role="alert">这条材料已经变化，请复制修改后的内容并重新打开。</p>}
      {error && <p role="alert">{error}</p>}
      <div className="ink-actions">
        <button className="btn btn-primary" disabled={saving || stale || body === formatNote(initial.sheet,initial.values) || body.length>6000 || !Object.values(values).some(value => !!value.trim())}
          onClick={() => void revise()}>{saving ? '保存中…' : '保存修改'}</button>
        <button className="btn" disabled={saving} onClick={close}>取消</button>
      </div>
    </div>
  </Modal>;
}
