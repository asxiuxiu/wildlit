import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PassageInput } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { errorText } from '../graph/edit';
import { api } from '../lib/api';
import { useUi } from '../store';
import { install } from '../studio/topics';

const newIds = () => ({ id: crypto.randomUUID(), turnId: crypto.randomUUID() });

export function ReadingThought({ passage, onCancel, onSaved }: {
  passage: PassageInput; onCancel: () => void; onSaved: () => void;
}) {
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState('');
  // 仅在原样重试时复用标识，避免丢失响应后把旧记录当作新内容。
  const [ids, setIds] = useState(newIds);
  const { quote, chapter } = passage;
  const invalid = quote.length < 2 || quote.length > 1200 || /[\r\n]/.test(quote);
  const source = useQuery({
    queryKey: ['reading-thought', passage.bookId, chapter, invalid ? '' : quote], queryFn: () => api.passage(passage),
    enabled: !invalid, gcTime: 0, retry: false,
  });
  const material = source.data?.material;
  function close() {
    if (saving) return;
    if (message.trim()) setDiscard(!discard);
    else onCancel();
  }
  async function save() {
    if (!material || saving || !message.trim()) return;
    setSaving(true);
    setError('');
    try {
      const topic = await api.startTurn({
        ...ids, purpose: 'collect', revision: 0, message, sources: [material],
        chat: false, organize: false, mode: 'follow', branch: '', only: false, exclude: [],
      });
      install(topic);
      const { view, setView, showToast } = useUi.getState();
      onSaved();
      showToast({ message: '念头和原文已记入积累', action: {
        label: '查看', run: () => setView({ kind: 'studio', purpose: 'collect', id: topic.id, back: view }),
      } });
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  }
  return (
    <Modal title="记个念头" width={520} initialFocus={discard ? '#continue-thought' : material ? '#reading-thought' : undefined} onClose={close}>
      <div className="modal-body ink-flow">
        <div className="source-piece">
          <span className="meta">{material ? material.attribution + ' · ' + material.title : '原文 · 第 ' + chapter + ' 章'}</span>
          <p>{quote.length > 1200 ? quote.slice(0, 1200) + '…' : quote}</p>
        </div>
        {invalid ? <div role="alert" className="field-error">请在同一段内选择 2 到 1200 字的原文。</div>
          : source.isFetching ? <span role="status">正在核对原文…</span>
          : source.isError ? <div role="alert" className="field-error">{errorText(source.error)} <button className="btn-text" onClick={() => void source.refetch()}>重试</button></div>
          : <><label className="form-field">
            <span>我的念头</span>
            <textarea id="reading-thought" className="textarea" rows={4} maxLength={6000}
              placeholder="读到这里，你想到了什么？" value={message} readOnly={saving}
              onChange={event => {
                setMessage(event.target.value);
                setDiscard(false);
                if (error) { setError(''); setIds(newIds()); }
              }} />
          </label>
          <span className="meta">原文和你的话会分开保存在同一个积累话题里。只记下，不调用模型。</span></>}
        {error && <div role="alert" className="field-error">{error}</div>}
      </div>
      <div className="modal-actions">
        {discard ? <>
          <span role="alert">放弃还没保存的念头？</span>
          <button className="btn" onClick={onCancel}>放弃</button>
          <button id="continue-thought" className="btn btn-primary" onClick={() => setDiscard(false)}>继续写</button>
        </> : <>
          <button className="btn" disabled={saving} onClick={close}>{invalid || source.isError ? '重选原文' : '取消'}</button>
          {material && <button className="btn btn-primary" disabled={!message.trim() || saving} onClick={() => void save()}>
            {saving ? '保存中…' : error ? '重试保存' : '只记下'}
          </button>}
        </>}
      </div>
    </Modal>
  );
}
