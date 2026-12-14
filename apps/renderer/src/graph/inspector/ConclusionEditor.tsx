import { modifier } from '../../lib/shortcut';
import { useState } from 'react';
import { CONCLUSION_BODY_MAX, type Conclusion, type ConclusionReview, type GraphNode } from '@inkframe/shared';
import { Modal } from '../../components/Modal';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import { ReviewTag } from '../StateBadges';
import { errorText, refreshNode } from '../edit';

const REVIEWS: ConclusionReview[] = ['confirmed', 'discussing', 'needs_reread', 'disputed'];

interface ConclusionEditorProps {
  node: GraphNode;
  /** 有值时编辑自己已写的结论；新建时正文从空开始，不预填 AI 措辞 */
  editing?: Conclusion;
  messageCount: number;
  onClose: () => void;
}

export function ConclusionEditor({ node, editing, messageCount, onClose }: ConclusionEditorProps) {
  const [body, setBody] = useState(editing?.bodyMd ?? '');
  const [appliesWhen, setAppliesWhen] = useState(editing?.appliesWhen ?? '');
  const [notWhen, setNotWhen] = useState(editing?.notWhen ?? '');
  const [review, setReview] = useState<ConclusionReview>(editing?.review ?? 'confirmed');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = body.trim().length > 0 && body.length <= CONCLUSION_BODY_MAX;

  const save = async (): Promise<void> => {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await api.patchConclusion(editing.id, { bodyMd: body.trim(), appliesWhen: appliesWhen.trim() || null, notWhen: notWhen.trim() || null, review });
      } else {
        const thread = await api.ensureThread(node.id);
        await api.createConclusion(thread.id, { bodyMd: body.trim(), ...(appliesWhen.trim() ? { appliesWhen: appliesWhen.trim() } : {}), ...(notWhen.trim() ? { notWhen: notWhen.trim() } : {}), review });
      }
      await queryClient.invalidateQueries({ queryKey: ['conclusions', node.id] });
      refreshNode(node.runId);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <Modal title={editing ? '编辑我的结论' : '我的结论'} onClose={onClose} width={560} initialFocus="textarea" testId="conclusion-editor">
      <div
        className="modal-body conclusion-editor"
        onKeyDown={(event) => { if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void save(); } }}
      >
        <p className="conclusion-source">来源：{node.typeLabel}「{node.title}」 · {messageCount > 0 ? `讨论 ${messageCount} 条` : '还没有讨论'}</p>
        <details className="ai-reference">
          <summary>AI 草稿 · 只读参考</summary>
          <p>{node.summary || '（摘要为空）'}</p>
        </details>
        <label className="form-field">
          <span>你的判断 <span className="meta mono">{body.length}/{CONCLUSION_BODY_MAX}</span></span>
          <textarea className="textarea" rows={6} value={body} onChange={(event) => setBody(event.target.value)} placeholder="用自己的话写下你对这一点的判断。这里不会被 AI 或重新分析改写。" data-testid="conclusion-body" />
        </label>
        <div className="conclusion-conditions">
          <label className="form-field"><span>适用条件</span><input className="input" value={appliesWhen} maxLength={200} onChange={(event) => setAppliesWhen(event.target.value)} placeholder="什么情况下成立" /></label>
          <label className="form-field"><span>不适用</span><input className="input" value={notWhen} maxLength={200} onChange={(event) => setNotWhen(event.target.value)} placeholder="什么情况下不成立" /></label>
        </div>
        <fieldset className="review-choice">
          <legend>状态</legend>
          {REVIEWS.map((item) => (
            <label key={item} className="review-choice-item" data-checked={review === item}>
              <input type="radio" name="conclusion-review" value={item} checked={review === item} onChange={() => setReview(item)} />
              <ReviewTag review={item} />
            </label>
          ))}
        </fieldset>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
      <div className="modal-actions">
        <span className="meta modal-actions-hint">{modifier}+Enter 保存</span>
        <button type="button" className="btn" onClick={onClose} disabled={saving}>取消</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!valid || saving} data-testid="conclusion-save">{saving ? '正在保存…' : editing ? '保存修改' : '保存为我的结论'}</button>
      </div>
    </Modal>
  );
}
