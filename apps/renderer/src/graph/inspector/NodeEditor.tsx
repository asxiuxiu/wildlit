import { attrName, attrValue } from './attributes';
import { modifier } from '../../lib/shortcut';
import { useMemo, useState } from 'react';
import { NODE_SUMMARY_MAX, NODE_TITLE_MAX, NODE_TITLE_MIN, type AttrField, type GraphNode, type LensTypesResponse, type PatchNodeRequest } from '@inkframe/shared';
import { errorText, saveNode } from '../edit';
import { ConflictDialog } from './ConflictDialog';

interface NodeEditorProps {
  node: GraphNode;
  types: LensTypesResponse | null;
  onDone: () => void;
}

type AttrDraft = Record<string, string | boolean>;

function toDraft(fields: AttrField[], attrs: Record<string, unknown>): AttrDraft {
  const draft: AttrDraft = {};
  for (const field of fields) {
    const value = attrs[field.key];
    if (field.kind === 'boolean') draft[field.key] = value === true;
    else if (field.kind === 'string[]') draft[field.key] = Array.isArray(value) ? value.join('、') : '';
    else draft[field.key] = value === undefined || value === null ? (field.kind === 'enum' ? field.options?.[0] ?? '' : '') : String(value);
  }
  return draft;
}

function fromDraft(fields: AttrField[], draft: AttrDraft): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  for (const field of fields) {
    const value = draft[field.key];
    if (field.kind === 'boolean') attrs[field.key] = value === true;
    else if (field.kind === 'string[]') attrs[field.key] = String(value ?? '').split(/[、,，\n]/).map((item) => item.trim()).filter(Boolean);
    else if (field.kind === 'int') attrs[field.key] = Number.parseInt(String(value ?? ''), 10);
    else attrs[field.key] = String(value ?? '');
  }
  return attrs;
}

/**
 * 编辑节点：标题 2–40 字、摘要 0–600 字、类型限本镜头、属性按类型字段。
 * 保存带乐观锁；冲突时弹出对话框，不自动合并，草稿保留在这里。
 */
export function NodeEditor({ node, types, onDone }: NodeEditorProps) {
  const [base] = useState(node.updatedAt);
  const [type, setType] = useState(node.type);
  const answering = node.type === 'finding';
  const [title, setTitle] = useState(node.title);
  const [summary, setSummary] = useState(node.summary);
  const [note, setNote] = useState('');
  const typeDef = types?.nodeTypes.find((item) => item.type === type);
  const fields = useMemo(() => typeDef?.fields ?? [], [typeDef]);
  const [attrs, setAttrs] = useState<AttrDraft>(() => toDraft(types?.nodeTypes.find((item) => item.type === node.type)?.fields ?? [], node.attrs));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ mine: PatchNodeRequest; current: GraphNode } | null>(null);

  const titleOk = title.trim().length >= NODE_TITLE_MIN && title.trim().length <= NODE_TITLE_MAX;
  const summaryOk = summary.length <= NODE_SUMMARY_MAX;
  const typeLabel = (key: string): string => types?.nodeTypes.find((item) => item.type === key)?.label ?? key;

  const changeType = (next: string): void => {
    setType(next);
    // 换类型：同名字段保留，其余按新类型的字段从空开始
    const nextFields = types?.nodeTypes.find((item) => item.type === next)?.fields ?? [];
    setAttrs(toDraft(nextFields, { ...node.attrs, ...fromDraft(fields, attrs) }));
  };

  const buildPatch = (): PatchNodeRequest => {
    const patch: PatchNodeRequest = {};
    if (title.trim() !== node.title) patch.title = title.trim();
    if (summary !== node.summary) patch.summaryMd = summary;
    if (type !== node.type) patch.type = type;
    const nextAttrs = fromDraft(fields, attrs);
    if (type !== node.type || JSON.stringify(nextAttrs) !== JSON.stringify(fromDraft(fields, toDraft(fields, node.attrs)))) patch.attrs = nextAttrs;
    if (note.trim()) patch.note = note.trim();
    return patch;
  };

  const save = async (patch: PatchNodeRequest, updatedAt: string): Promise<void> => {
    if (Object.keys(patch).filter((key) => key !== 'note').length === 0) { onDone(); return; }
    setSaving(true);
    setError(null);
    try {
      const result = await saveNode(node, patch, updatedAt);
      if (result.ok) { setConflict(null); onDone(); }
      else setConflict({ mine: patch, current: result.conflict });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="node-editor"
      data-testid="node-editor"
      onSubmit={(event) => { event.preventDefault(); if (titleOk && summaryOk) void save(buildPatch(), base); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); }
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && titleOk && summaryOk) { event.preventDefault(); void save(buildPatch(), base); }
      }}
    >
      {!answering && <label className="form-field">
        <span>类型 <span className="meta">只能在本拆法的角度里选</span></span>
        <select className="select" value={type} onChange={(event) => changeType(event.target.value)} data-testid="edit-type">
          {(types?.nodeTypes ?? [{ type: node.type, label: node.typeLabel }]).map((item) => <option key={item.type} value={item.type}>{item.label}</option>)}
        </select>
      </label>}
      {answering ? <p className="editor-question">{node.typeQuestion}</p>
        : typeDef && <p className="editor-question"><span className="inspector-question-label">回答</span>{typeDef.question}</p>}
      <label className="form-field">
        <span>{answering ? '回答' : '标题'} <span className="meta mono" data-over={!titleOk}>{title.trim().length}/{NODE_TITLE_MAX}</span></span>
        <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} aria-invalid={!titleOk} data-testid="edit-title" autoFocus />
      </label>
      <label className="form-field">
        <span>{answering ? '补充说明（选填）' : '摘要'} <span className="meta mono" data-over={!summaryOk}>{summary.length}/{NODE_SUMMARY_MAX}</span></span>
        <textarea className="textarea" rows={6} value={summary} onChange={(event) => setSummary(event.target.value)} aria-invalid={!summaryOk} data-testid="edit-summary" />
      </label>
      {fields.length > 0 ? (
        <fieldset className="attr-editor">
          <legend>属性</legend>
          {fields.map((field, index) => (
            <label key={field.key} className="attr-field">
              <span>{attrName(field.key, index)}</span>
              {field.kind === 'enum' ? (
                <select className="select" value={String(attrs[field.key] ?? '')} onChange={(event) => setAttrs({ ...attrs, [field.key]: event.target.value })}>
                  {(field.options ?? []).map((option) => <option key={option} value={option}>{attrValue(field.key, option)}</option>)}
                </select>
              ) : field.kind === 'boolean' ? (
                <input type="checkbox" checked={attrs[field.key] === true} onChange={(event) => setAttrs({ ...attrs, [field.key]: event.target.checked })} />
              ) : (
                <input className="input" type={field.kind === 'int' ? 'number' : 'text'} value={String(attrs[field.key] ?? '')} placeholder={field.kind === 'string[]' ? '多项用顿号分隔' : ''} onChange={(event) => setAttrs({ ...attrs, [field.key]: event.target.value })} />
              )}
            </label>
          ))}
        </fieldset>
      ) : null}
      <label className="form-field">
        <span>修改说明 <span className="meta">可选，会记在修订里</span></span>
        <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
      </label>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="editor-actions">
        <span className="meta" title="Esc 取消">{modifier}+Enter 保存</span>
        <button type="button" className="btn btn-sm" onClick={onDone} disabled={saving}>取消</button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={saving || !titleOk || !summaryOk} data-testid="edit-save">{saving ? '正在保存…' : '保存修改'}</button>
      </div>
      {conflict ? (
        <ConflictDialog
          mine={conflict.mine}
          current={conflict.current}
          typeLabel={typeLabel}
          busy={saving}
          onCancel={() => setConflict(null)}
          onOverwrite={() => void save(conflict.mine, conflict.current.updatedAt)}
        />
      ) : null}
    </form>
  );
}
