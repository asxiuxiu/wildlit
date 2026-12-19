import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  trialCases, trialOutputLimit, trialSystem, TrialKindSchema,
  type SourceSummary, type TrialKind,
} from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api, ApiError } from '../lib/api';

const verdicts = { received: '收到回复', matched: '符合示例', mismatch: '与示例不符' };

export function ModelTrial({ source, close }: { source: SourceSummary; close: () => void }) {
  const client = useQueryClient();
  const [model, choose] = useState(source.models[0]?.id ?? '');
  const [kind, select] = useState<TrialKind>('short');
  const [sample, show] = useState('');
  const [error, warn] = useState('');
  const [busy, pending] = useState(false);
  const active = useRef<AbortController | null>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (sample || error) outcome.current?.scrollIntoView({ block:'nearest' });
  }, [sample, error]);
  const last = source.trials?.find(t => t.modelId === model && t.kind === kind);
  const prompt = trialCases[kind].prompt;
  const reset = () => { show(''); warn(''); };

  async function send() {
    if (active.current || !model || !source.trialVersion) return;
    const request = new AbortController();
    active.current = request;
    // 发出后提交按钮会禁用，先把焦点移到可中止请求的按钮，让 Esc 仍由对话框处理。
    stop.current?.focus();
    reset();
    pending(true);
    try {
      const { record, sample } = await api.trialModel({
        sourceId: source.id, modelId: model, kind, version: source.trialVersion,
      }, request.signal);
      if (request.signal.aborted) return;
      client.setQueryData<SourceSummary[]>(['sources'], rows => rows?.map(row =>
        row.id === source.id && row.trialVersion === record.version
          ? { ...row, trials: [record, ...(row.trials ?? []).filter(t => t.modelId !== model || t.kind !== kind)] }
          : row));
      show(sample);
    } catch (e) {
      if (!request.signal.aborted) warn(e instanceof ApiError ? e.message : '连接中断，请检查网络后重试。');
    } finally {
      active.current = null;
      if (!request.signal.aborted) pending(false);
    }
  }

  return <Modal title="模型试聊" onClose={close} initialFocus="select">
    <div className="modal-body model-trial">
      <p>{source.name} · {source.protocol}<br/>{source.baseUrl}</p>
      <label className="form-field">
        <span>试聊模型</span>
        <select className="select" aria-label="试聊模型" value={model} disabled={busy}
          onChange={e => { reset(); choose(e.target.value); }}>
          {source.models.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}
        </select>
      </label>
      <label className="form-field">
        <span>试聊项目</span>
        <select className="select" aria-label="试聊项目" value={kind} disabled={busy}
          onChange={e => { reset(); select(TrialKindSchema.parse(e.target.value)); }}>
          {TrialKindSchema.options.map(k => <option key={k} value={k}>{trialCases[k].label}</option>)}
        </select>
      </label>
      <details key={kind} open={kind !== 'correction'}>
        <summary>查看将发送的虚构样本</summary>
        <p>{trialSystem}</p><p>{prompt}</p>
      </details>
      <p>仅发送上面的样本，不带书库和对话。共 1 次请求，输入粗估 {Math.ceil((prompt.length + trialSystem.length) / 2)} token，输出上限 {trialOutputLimit} token。费用以服务商为准，停止后仍可能计费。</p>
      <div ref={outcome}>
        {error && <p role="alert" className="field-error">{error}</p>}
        <div role="status">
          {busy && <p>正在等待回复…</p>}
          {!busy && (last ? <>
            <strong>{sample ? '本次' : '上次'} · {verdicts[last.result]}</strong>
            <p>{new Date(last.at).toLocaleString()} · {last.elapsedMs} ms · 输入约 {last.tokensIn}，输出 {last.tokensOut || '未报告'} token</p>
            {sample && <p className="trial-sample">{sample}</p>}
          </> : <p>这个模型还没试过此样本。</p>)}
        </div>
      </div>
      <p className="meta">结果只代表这条样本。本机只保留最近一次结果和用量，关闭后不保留回复。试聊不会切换默认模型。</p>
    </div>
    <div className="modal-actions">
      <button className="btn" type="button" ref={stop} onClick={close}>{busy ? '停止并关闭' : '关闭'}</button>
      <button className="btn btn-primary" type="button" disabled={busy || !model || !source.trialVersion}
        onClick={() => void send()}>发送一次</button>
    </div>
  </Modal>;
}
