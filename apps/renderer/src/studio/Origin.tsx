import { useRef, useState } from 'react';
import { TOPIC_ORIGINS, TopicOriginSchema, type TopicOrigin } from '@inkframe/shared';
import { CopyButton } from '../components/DiscussionControls';
import { Modal } from '../components/Modal';
import '../styles/origin.css';

export function OriginLine({origin}:{origin:TopicOrigin}) {
  const label = TOPIC_ORIGINS[origin.kind]+' · '+origin.title;
  return <div className="origin-line">
    {origin.link ? <>
      <details><summary>{label}</summary><span>{origin.link}</span></details>
      <CopyButton text={origin.link} label="复制出处链接"/>
    </> : <span>{label}</span>}
  </div>;
}

export function OriginPicker({value,onChange,onClose}:{
  value?:TopicOrigin; onChange:(value?:TopicOrigin)=>void; onClose:()=>void;
}) {
  const [kind,select] = useState<TopicOrigin['kind']>(value?.kind ?? 'other');
  const [title,write] = useState(value?.title ?? '');
  const [link,edit] = useState(value?.link ?? '');
  const field = useRef<HTMLInputElement>(null);
  const [error,fail] = useState('');
  function save() {
    const origin = TopicOriginSchema.safeParse({kind,title,...(link.trim() ? {link} : {})});
    if (!origin.success) {
      fail('请填写完整的 http 或 https 链接，去掉账号和密码，或留空。');
      field.current?.focus();
      return;
    }
    onChange(origin.data);
    onClose();
  }
  return <Modal title={value ? '编辑出处' : '附上出处'} width={450} onClose={onClose} initialFocus="input">
    <form onSubmit={e => { e.preventDefault(); save(); }}>
      <div className="modal-body origin-editor">
        <label>出处类型<select className="select" value={kind} onChange={e => select(e.target.value as TopicOrigin['kind'])}>
          {Object.entries(TOPIC_ORIGINS).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>出处标题<input className="input" maxLength={200} placeholder="书名、报道，或你记得的片名" value={title}
          onChange={e => write(e.target.value)} /></label>
        <label>出处链接<input className="input" inputMode="url" spellCheck={false} placeholder="可选" maxLength={2048} value={link}
          ref={field} aria-invalid={!!error} onChange={e => { edit(e.target.value); fail(''); }}/></label>
        {error && <p className="field-error" role="alert">{error}</p>}
        <p className="meta">出处随对话保存，开启书库同步后也会同步。象外不会读取这个链接，也不会把出处发给模型。</p>
      </div>
      <div className="modal-actions">
        {value && <button type="button" className="btn btn-ghost" onClick={()=>{ onChange(); onClose(); }}>移除出处</button>}
        <button className="btn" type="button" onClick={onClose}>取消</button>
        <button className="btn btn-primary" type="submit" disabled={!title.trim()}>保存出处</button>
      </div>
    </form>
  </Modal>;
}
