import { type Ref, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PLAN_CHECKS, planSentences, type PlanCard, type PlanCheck } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';

type Focus = PlanCheck['focus'];

export function CardCheck({ card, revision, planId, disabled, checkRef }: {
  checkRef: Ref<HTMLDetailsElement>;
  card: PlanCard; revision: number; planId: string; disabled: boolean;
}) {
  const [focus, setFocus] = useState<Focus>(card.type === 'chapter' ? 'serial' : card.type === 'promise' ? 'promise' : 'choice');
  const [confirm, setConfirm] = useState<PlanCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ sentence: number; prompt: number } | null>(null);
  const model = useQuery({ queryKey: ['default-model'], queryFn: api.getDefaultModel }).data;
  const sources = useQuery({ queryKey: ['sources'], queryFn: api.listSources });
  const prompts = PLAN_CHECKS[focus];
  const canAsk = Boolean(model && !disabled && card.notes.trim());

  async function ask(input: PlanCheck) {
    setConfirm(null);
    setBusy(true);
    setError('');
    setResult(null);
    try { setResult(await api.checkPlan(planId, input)); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <details className="card-check" ref={checkRef}>
    <summary>构思自查 · 自己先想</summary>
    <div className="plan-form">
      <select className="select" aria-label="自查角度" value={focus} disabled={busy}
        onChange={event => { setFocus(event.target.value as Focus); setResult(null); setError(''); }}>
        {Object.entries(PLAN_CHECKS).map(([key, group]) => <option key={key} value={key}>{group[0]}</option>)}
      </select>
      <p className="meta">本地问题，任选一个想想。答案由你写在上面的笔记里。</p>
      <ol>{prompts.slice(1).map((prompt, index) => <li key={prompt} data-chosen={!disabled && result?.prompt === index + 1}>{prompt}</li>)}</ol>
      <button type="button" className="btn" disabled={!canAsk || busy} onClick={() => model && setConfirm({ ...model, cardId: card.id, revision, focus })}>
        {busy ? '正在定位…' : '请 AI 选一句最值得追问的笔记'}
      </button>
      <p className="meta">{!model ? '如需 AI 选题，请先在设置中配置默认模型。' : !canAsk ? '先写下自己的构思并保存卡片。' : '可选。AI 只能选句和选题，不生成剧情。'}</p>
      {error && <p role="alert">{error}</p>}
      {!disabled && result && <div className="plan-advice" role="status">
        <p>你的原话</p><blockquote>{planSentences(card.notes)[result.sentence - 1]}</blockquote>
        <strong>{prompts[result.prompt]}</strong>
        <button type="button" className="btn-text" onClick={() => setResult(null)}>忽略这次追问</button>
      </div>}
    </div>
    {confirm && <Modal title="发送前核对" onClose={() => setConfirm(null)}>
      <div className="settings-section">
        <p>将发送给 {sources.data?.find(item => item.id === confirm.sourceId)?.name ?? confirm.sourceId} / {confirm.modelId}。可能产生模型费用。</p>
        <p>本次仅发送这张卡片已保存的笔记和「{prompts[0]}」三道问题。其他卡片、书名和原文不会附带发送。</p>
        <blockquote className="check-preview">{card.notes}</blockquote>
        <div className="settings-row">
          <button className="btn" onClick={() => setConfirm(null)}>继续自己想</button>
          <button className="btn btn-primary" disabled={!canAsk} onClick={() => ask(confirm)}>确认发送</button>
        </div>
      </div>
    </Modal>}
  </details>;
}
