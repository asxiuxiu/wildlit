import { useState } from 'react';
import type { SourceSummary } from '@inkframe/shared';
import { ModelTrial } from './ModelTrial';

interface Props {
  source: SourceSummary;
  onEdit: () => void;
  onRemove: () => void;
  removing: boolean;
}

export function SourceRow({ source, onEdit, onRemove, removing }: Props) {
  const test = source.lastTest;
  const [trial, setTrial] = useState(false);
  return (
    <li className="source-row">
      <div className="source-info">
        <div className="source-name-row">
          <span className="source-name">{source.name}</span>
          <span className="badge">{source.protocol}</span>
          {test ? (
            <span className="badge" data-tone={test.ok ? 'ok' : 'danger'}>
              {test.ok ? '已连接' : `失败 · ${test.code ?? ''}`}
            </span>
          ) : (
            <span className="badge">未测试</span>
          )}
        </div>
        <div className="source-meta meta">
          <span className="mono">{source.baseUrl}</span>
          <span aria-hidden="true">·</span>
          <span>{source.models.length} 个模型</span>
          <span aria-hidden="true">·</span>
          {source.keyUnreadable ? (
            <span className="badge" data-tone="danger" data-testid="key-unreadable" title="密文还在，但这台电脑上的系统安全存储解不开它">Key 读不出 · 请重新填写</span>
          ) : (
            <span className="mono">{source.maskedKey ?? '未保存密钥'}</span>
          )}
          {source.hasDevKey ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="badge" data-tone="ok" title="密钥来自本机 models.json 或 dev-keys.json，不会写进安全存储">
                本机配置密钥
              </span>
            </>
          ) : null}
        </div>
      </div>
      <div className="source-actions">
        <button type="button" className="btn btn-sm" disabled={removing || !source.models.length || !source.trialVersion}
          onClick={() => setTrial(true)}>试聊</button>
        <button type="button" className="btn btn-sm" onClick={onEdit}>
          编辑
        </button>
        <button type="button" className="btn btn-sm btn-danger" disabled={removing} onClick={onRemove}>
          {removing ? '删除中…' : '删除'}
        </button>
      </div>
      {trial && <ModelTrial key={source.trialVersion} source={source} close={() => setTrial(false)} />}
    </li>
  );
}
