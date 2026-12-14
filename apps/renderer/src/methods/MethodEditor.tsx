import { modifier } from '../lib/shortcut';
import { useEffect, useRef, useState } from 'react';
import { METHOD_FIELD_LABELS, METHOD_NAME_MAX, METHOD_REQUIRED_FIELDS, METHOD_TEXT_MAX, type MethodDraft, type MethodField, type MethodFields, type MethodSourceRef } from '@inkframe/shared';
import { api, ApiError } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi, type View } from '../store';
import { AutoTextarea } from '../practice/artifacts/AutoTextarea';
import { invalidateMethods, useMethod, useMethodDrafts, useSourcePreview } from './data';

const EMPTY: MethodFields = { name: '', claim: '', appliesWhen: '', notWhen: '', explanation: '' };

const HINTS: Record<MethodField, string> = {
  name: '一个你自己记得住的短名，例如「失控开场」',
  claim: '这条方法主张什么：怎样写、为什么有效',
  appliesWhen: '什么情况下用它（可选）',
  notWhen: '什么情况下它会失效或适得其反',
  explanation: '用你自己的话说你为什么相信它',
};

const ORDER: MethodField[] = ['name', 'claim', 'appliesWhen', 'notWhen', 'explanation'];

const errorText = (error: unknown): string => (error instanceof ApiError ? error.message : '保存失败，请重试');

/**
 * 方法编辑器：「主张」「不适用条件」「我的解释」与名称必填，缺项不允许保存并标出缺哪项。
 * 初值只取用户自己的文字（结论正文与条件）；采纳 AI 建议时表单是空的，建议只在右侧作参考。
 */
export function MethodEditor({ source, methodId, draftId, back }: { source?: MethodSourceRef; methodId?: string; draftId?: string; back?: View }) {
  const setView = useUi((state) => state.setView);
  const showToast = useUi((state) => state.showToast);
  const existing = useMethod(methodId);
  const effectiveSource: MethodSourceRef | undefined = methodId ? undefined : source ?? { kind: 'manual' };
  const preview = useSourcePreview(effectiveSource);
  const [fields, setFields] = useState<MethodFields | null>(null);
  const [missing, setMissing] = useState<MethodField[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refs = useRef<Partial<Record<MethodField, HTMLTextAreaElement | HTMLInputElement | null>>>({});
  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);

  useEffect(() => {
    if (fields) return;
    if (methodId) {
      if (existing.data) setFields({ name: existing.data.name, claim: existing.data.claim, appliesWhen: existing.data.appliesWhen, notWhen: existing.data.notWhen, explanation: existing.data.explanation });
      return;
    }
    if (!preview.data) return;
    const own = draftId ? null : preview.data.userText;
    setFields(own ? { ...EMPTY, claim: own.claim, appliesWhen: own.appliesWhen, notWhen: own.notWhen } : EMPTY);
  }, [fields, methodId, existing.data, preview.data, draftId]);

  // 表单初次就绪时聚焦第一个还空着的必填项，之后不再抢焦点
  const focused = useRef(false);
  useEffect(() => {
    if (!fields || focused.current) return;
    focused.current = true;
    const first = ORDER.find((key) => !fields[key].trim() && METHOD_REQUIRED_FIELDS.includes(key)) ?? 'name';
    refs.current[first]?.focus();
  }, [fields]);

  const leave = (): void => setView(back ?? { kind: 'method' });

  if ((methodId && existing.isError) || preview.isError) {
    return <div className="page"><div className="empty" role="alert"><p>{errorText(existing.error ?? preview.error)}</p><button type="button" className="btn" onClick={leave}>返回</button></div></div>;
  }
  if (!fields) {
    return <div className="page method-editor"><div className="list-skeleton">{[40, 90, 90, 70, 90].map((width, index) => <div key={index} className="skeleton" style={{ width: `${width}%`, height: index === 0 ? 16 : 36 }} />)}</div></div>;
  }

  const set = (key: MethodField, value: string): void => {
    setFields({ ...fields, [key]: value });
    if (missing.includes(key) && value.trim()) setMissing(missing.filter((item) => item !== key));
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    const lacking = METHOD_REQUIRED_FIELDS.filter((key) => !fields[key].trim());
    if (lacking.length > 0) {
      setMissing(lacking);
      setError(`还缺：${lacking.map((key) => METHOD_FIELD_LABELS[key]).join('、')}`);
      refs.current[lacking[0]!]?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = methodId ? await api.updateMethod(methodId, fields) : await api.createMethod({ ...fields, source: effectiveSource ?? { kind: 'manual' }, ...(draftId ? { draftId } : {}) });
      queryClient.setQueryData(['method', saved.id], saved);
      invalidateMethods(saved.id);
      showToast({ message: methodId ? '方法已更新' : `已保存到方法库：${saved.name}` });
      setView({ kind: 'method', methodId: saved.id });
    } catch (err) {
      const detail = err instanceof ApiError ? (err.detail as { missing?: MethodField[] } | undefined) : undefined;
      if (detail?.missing) setMissing(detail.missing);
      setError(errorText(err));
      setSaving(false);
    }
  };

  const sourceLabel = methodId ? existing.data?.source.label : preview.data?.label;
  return (
    <div
      className="page method-editor"
      data-testid="method-editor"
      onKeyDown={(event) => { if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void save(); } }}
    >
      <div className="method-editor-head">
        <div>
          <h1>{methodId ? '编辑方法' : '保存为我的方法'}</h1>
          <p className="meta">{draftId ? 'AI 建议在右侧，只作参考：用你自己的话重写，保存后才进方法库。' : '只有你保存的内容会进方法库；AI 不会写入这里。'}</p>
        </div>
      </div>
      <div className="method-editor-body">
        <form className="method-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          {ORDER.map((key) => {
            const required = METHOD_REQUIRED_FIELDS.includes(key);
            const id = `method-field-${key}`;
            return (
              <div key={key} className="method-field" data-missing={missing.includes(key)}>
                <label htmlFor={id}>{METHOD_FIELD_LABELS[key]}{required ? <span className="method-required" aria-label="必填">*</span> : <span className="meta">可选</span>}</label>
                {key === 'name' ? (
                  <input id={id} ref={(element) => { refs.current[key] = element; }} className="input" value={fields[key]} maxLength={METHOD_NAME_MAX} placeholder={HINTS[key]} onChange={(event) => set(key, event.target.value)} aria-invalid={missing.includes(key)} data-testid={`method-${key}`} />
                ) : (
                  <AutoTextarea id={id} ref={(element: HTMLTextAreaElement | null) => { refs.current[key] = element; }} className="input method-textarea" rows={2} value={fields[key]} maxLength={METHOD_TEXT_MAX} placeholder={HINTS[key]} onChange={(event) => set(key, event.target.value)} aria-invalid={missing.includes(key)} data-testid={`method-${key}`} />
                )}
                {missing.includes(key) ? <span className="field-error">请填写{METHOD_FIELD_LABELS[key]}</span> : null}
              </div>
            );
          })}
          <div className="method-field">
            <span className="method-source-title">来源</span>
            <p className="method-source-label" data-testid="method-source-label">{sourceLabel ?? '…'}</p>
          </div>
        </form>
        {!methodId && preview.data && preview.data.excerpt.length > 0 ? (
          <aside className="method-source" aria-label="来源材料">
            <h3>来源材料</h3>
            <ul>
              {preview.data.excerpt.map((item, index) => (
                <li key={index} data-role={item.role}><span className="method-role">{item.role === 'user' ? '我' : item.role === 'ai' ? 'AI' : '拆书'}</span><p>{item.text}</p></li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
      <div className="attempt-foot">
        {error ? <span className="field-error" role="alert" data-testid="method-error">{error}</span> : <span className="meta">带 * 的必填；{modifier}+Enter 保存</span>}
        <span className="spacer" />
        <button type="button" className="btn" onClick={leave} disabled={saving}>取消</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving} data-testid="method-save">{saving ? '正在保存…' : methodId ? '保存修改' : '保存到方法库'}</button>
      </div>
    </div>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  return <span className="mono">{Math.max(0, Math.round((now - Date.parse(since)) / 1000))} s</span>;
}

/** 一条 AI 建议：显式标「AI 建议 · 未保存」，与已保存的方法物理分开 */
export function DraftCard({ draft, onAdopt, onDismiss }: { draft: MethodDraft; onAdopt?: () => void; onDismiss: () => void }) {
  return (
    <article className="draft-card" data-status={draft.status} data-testid="method-draft">
      <div className="draft-card-head"><span className="draft-pill">AI 建议 · 未保存</span><span className="meta">{draft.source.label}</span></div>
      {draft.status === 'pending' ? <div className="feedback-skeleton"><p className="meta">模型正在读来源材料 · <Elapsed since={draft.createdAt} /></p>{[90, 70, 80].map((width) => <div key={width} className="skeleton" style={{ width: `${width}%` }} />)}</div> : null}
      {draft.status === 'failed' && draft.error ? <p className="field-error" role="alert">{draft.error.message}</p> : null}
      {draft.payload ? (
        <dl className="draft-fields">
          {draft.payload.name ? <><dt>名称</dt><dd>{draft.payload.name}</dd></> : null}
          <dt>主张</dt><dd>{draft.payload.claim}</dd>
          {draft.payload.appliesWhen ? <><dt>适用</dt><dd>{draft.payload.appliesWhen}</dd></> : null}
          {draft.payload.notWhen ? <><dt>不适用</dt><dd>{draft.payload.notWhen}</dd></> : null}
          {draft.payload.uncertainty ? <><dt>来源与不确定性</dt><dd>{draft.payload.uncertainty}</dd></> : null}
        </dl>
      ) : null}
      <div className="draft-actions">
        <button type="button" className="btn-text" onClick={onDismiss}>丢弃</button>
        {onAdopt && draft.status === 'ready' ? <button type="button" className="btn btn-sm btn-primary" onClick={onAdopt} data-testid="draft-adopt">采纳并编辑</button> : null}
      </div>
    </article>
  );
}

/** 编辑器右侧：这个来源的 AI 建议；「让 AI 建议」是显式动作，只写草稿 */
export function SuggestionPanel({ source, draftId }: { source?: MethodSourceRef; draftId?: string }) {
  const filter = source?.id ? { sourceKind: source.kind, sourceId: source.id } : {};
  const drafts = useMethodDrafts(filter, Boolean(source?.id));
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = drafts.data ?? [];
  const shown = list.find((item) => item.id === draftId) ?? list[0];
  const ask = async (): Promise<void> => {
    if (!source) return;
    setAsking(true);
    setError(null);
    try {
      await api.suggestMethod(source);
      await queryClient.invalidateQueries({ queryKey: ['method-drafts'] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setAsking(false);
    }
  };
  const dismiss = async (id: string): Promise<void> => {
    await api.dismissMethodDraft(id).catch(() => undefined);
    await queryClient.invalidateQueries({ queryKey: ['method-drafts'] });
  };
  return (
    <div className="inspector-content suggestion-panel" data-testid="suggestion-panel">
      <div className="panel-head"><span>AI 建议</span><span className="draft-pill">不会自动进入方法库</span></div>
      <div className="inspector-scroll">
        {!source?.id ? <p className="meta">直接新建或编辑已保存的方法时没有来源材料，AI 不提供建议。</p> : null}
        {source?.id && !shown ? <p className="meta">可以请 AI 根据来源材料起草一条建议，放在这里作参考；表单不会被填入，保存的永远是你自己写的内容。</p> : null}
        {shown ? <DraftCard draft={shown} onDismiss={() => void dismiss(shown.id)} /> : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
      {source?.id ? (
        <div className="feedback-actions">
          <button type="button" className="btn" onClick={() => void ask()} disabled={asking || shown?.status === 'pending'} data-testid="method-suggest">{asking ? '正在请求…' : shown ? '再请 AI 建议一次' : '让 AI 建议'}</button>
        </div>
      ) : null}
    </div>
  );
}
