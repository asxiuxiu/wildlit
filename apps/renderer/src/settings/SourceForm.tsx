import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ModelInfo, ProviderPreset, ProviderProtocol, SourceSummary } from '@inkframe/shared';
import { api } from '../lib/api';

interface Props {
  source: SourceSummary | null;
  preset: ProviderPreset | null;
  onClose: () => void | Promise<void>;
}

interface FormState {
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  models: ModelInfo[];
}

function initFrom(source: SourceSummary | null, preset: ProviderPreset | null): FormState {
  if (source) {
    return {
      name: source.name,
      protocol: source.protocol,
      baseUrl: source.baseUrl,
      apiKey: '',
      models: source.models,
    };
  }
  if (preset) {
    return {
      name: preset.label,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      apiKey: '',
      models: preset.models,
    };
  }
  return {
    name: '',
    protocol: 'openai-chat',
    baseUrl: '',
    apiKey: '',
    models: [],
  };
}

export function SourceForm({ source, preset, onClose }: Props) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<FormState>(() => initFrom(source, preset));
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(source?.id ?? null);

  useEffect(() => {
    setState(initFrom(source, preset));
    setSavedId(source?.id ?? null);
    setTestResult(null);
    setErrorMessage(null);
  }, [source, preset]);

  useEffect(() => {
    if (!showKey) return;
    const timer = setTimeout(() => setShowKey(false), 3000);
    return () => clearTimeout(timer);
  }, [showKey]);

  const isEdit = source !== null;
  const canSubmit = state.name.trim() !== '' && state.baseUrl.trim() !== '' && (isEdit || state.apiKey.trim() !== '');

  const updateModel = (index: number, patch: Partial<ModelInfo>): void => {
    setState((current) => {
      const next = [...current.models];
      next[index] = { ...next[index]!, ...patch };
      return { ...current, models: next };
    });
  };

  const removeModel = (index: number): void => {
    setState((current) => ({
      ...current,
      models: current.models.filter((_, idx) => idx !== index),
    }));
  };

  const addModel = (): void => {
    setState((current) => ({
      ...current,
      models: [...current.models, { id: '', displayName: '', contextWindow: null }],
    }));
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: state.name.trim(),
        baseUrl: state.baseUrl.trim(),
        models: state.models.filter((m) => m.id.trim() !== ''),
      };
      if (savedId) {
        const patch: { name: string; baseUrl: string; models: ModelInfo[]; apiKey?: string } = { ...payload };
        if (state.apiKey.trim() !== '') patch.apiKey = state.apiKey.trim();
        const updated = await api.patchSource(savedId, patch);
        return updated.id;
      }
      const created = await api.createSource({
        name: payload.name,
        protocol: state.protocol,
        baseUrl: payload.baseUrl,
        apiKey: state.apiKey.trim(),
        models: payload.models,
      });
      return created.id;
    },
    onSuccess: async (id) => {
      setSavedId(id);
      setErrorMessage(null);
      await queryClient.invalidateQueries({ queryKey: ['sources'] });
      // 保存成功后自动测一次
      testMutation.mutate(id);
    },
    onError: (error) => {
      setErrorMessage((error as Error).message);
    },
  });

  const testMutation = useMutation({
    mutationFn: async (id: string) => api.testSource(id),
    onSuccess: async (result) => {
      if (result.ok) {
        setTestResult({ ok: true, message: `已连接，返回 ${result.models.length} 个模型` });
        setState((current) => ({ ...current, models: result.models }));
      } else {
        setTestResult({ ok: false, message: `${result.message}（${result.code}）` });
      }
      await queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
    onError: (error) => {
      setTestResult({ ok: false, message: (error as Error).message });
    },
  });

  const fetchModels = (): void => {
    if (!savedId) {
      setErrorMessage('先保存来源，再获取模型列表');
      return;
    }
    testMutation.mutate(savedId);
  };

  const saving = saveMutation.isPending;
  const testing = testMutation.isPending;
  const busy = saving || testing;

  const keyPlaceholder = useMemo(() => {
    if (source?.maskedKey) return `已保存 ${source.maskedKey}（输入新值覆盖）`;
    return 'sk-...';
  }, [source]);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="配置模型来源">
      <div className="dialog source-form">
        <h3>{isEdit ? '编辑模型来源' : '添加模型来源'}</h3>

        <label className="form-field">
          <span>名称</span>
          <input
            type="text"
            className="input"
            value={state.name}
            onChange={(event) => setState((s) => ({ ...s, name: event.target.value }))}
            placeholder="例如 Kimi for Coding"
            autoFocus
          />
        </label>

        <label className="form-field">
          <span>协议</span>
          <select
            className="select"
            value={state.protocol}
            disabled={isEdit}
            onChange={(event) => setState((s) => ({ ...s, protocol: event.target.value as ProviderProtocol }))}
          >
            <option value="openai-chat">openai-chat</option>
          </select>
        </label>

        <label className="form-field">
          <span>API Key{isEdit ? '（留空则不修改）' : ''}</span>
          <div className="key-input-row">
            <input
              type={showKey ? 'text' : 'password'}
              className="input"
              value={state.apiKey}
              onChange={(event) =>
                setState((s) => ({ ...s, apiKey: event.target.value.replace(/^\s+|\s+$/g, '') }))
              }
              placeholder={keyPlaceholder}
              autoComplete="off"
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? '隐藏密钥' : '显示密钥'}
            >
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>
        </label>

        <label className="form-field">
          <span>地址</span>
          <input
            type="text"
            className="input mono"
            value={state.baseUrl}
            onChange={(event) => setState((s) => ({ ...s, baseUrl: event.target.value }))}
            placeholder="https://api.example.com/v1"
          />
        </label>

        <div className="form-field">
          <div className="model-table-head">
            <span>模型 {state.models.length > 0 ? `（${state.models.length}）` : ''}</span>
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={addModel}>
                添加行
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!savedId || busy}
                onClick={fetchModels}
                title={savedId ? '调用 GET {baseUrl}/models' : '先保存来源'}
              >
                {testing ? '获取中…' : '获取模型列表'}
              </button>
            </div>
          </div>
          {state.models.length === 0 ? (
            <p className="quiet-note">还没有模型。点击「添加行」手填，或保存后点「获取模型列表」。</p>
          ) : (
            <table className="model-table">
              <thead>
                <tr>
                  <th>模型 ID</th>
                  <th>显示名</th>
                  <th>上下文</th>
                  <th aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {state.models.map((model, index) => (
                  <tr key={index}>
                    <td>
                      <input
                        type="text"
                        className="input mono"
                        value={model.id}
                        onChange={(event) => updateModel(index, { id: event.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        className="input"
                        value={model.displayName}
                        onChange={(event) => updateModel(index, { displayName: event.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        className="input mono"
                        value={model.contextWindow ?? ''}
                        placeholder="未知"
                        onChange={(event) => {
                          const raw = event.target.value;
                          updateModel(index, {
                            contextWindow: raw === '' ? null : Number.parseInt(raw, 10) || null,
                          });
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="删除模型"
                        onClick={() => removeModel(index)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {errorMessage ? <div className="error-box">{errorMessage}</div> : null}
        {testResult ? (
          <div className={testResult.ok ? 'hint-bar test-ok' : 'error-box'}>
            {testResult.ok ? '✓ ' : ''}
            {testResult.message}
          </div>
        ) : null}

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => void onClose()} disabled={busy}>
            关闭
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSubmit || busy}
            onClick={() => saveMutation.mutate()}
          >
            {saving ? '保存中…' : testing ? '测试中…' : '保存并测试'}
          </button>
        </div>
      </div>
    </div>
  );
}
