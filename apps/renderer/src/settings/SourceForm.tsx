import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ModelInfo, ProviderPreset, ProviderProtocol, SourceSummary } from '@inkframe/shared';
import { api } from '../lib/api';

interface Props {
  source: SourceSummary | null;
  preset: ProviderPreset | null;
  onClose: () => void | Promise<void>;
}

interface TestInput {
  id: string;
  keepTable: boolean;
  models: ModelInfo[];
}

interface FormState {
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  models: ModelInfo[];
}

const PROTOCOL_LABELS: Record<ProviderProtocol, string> = {
  'openai-chat': 'OpenAI 兼容',
  'anthropic-chat': 'Anthropic',
};

function initFrom(source: SourceSummary | null, preset: ProviderPreset | null): FormState {
  if (source?.id) {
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
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const savedIdRef = useRef<string | null>(source?.id ?? null);
  const modelListEdited = useRef(false);

  useEffect(() => {
    setState(initFrom(source, preset));
    setSavedId(source?.id ?? null);
    savedIdRef.current = source?.id ?? null;
    setTestResult(null);
    setErrorMessage(null);
    setShowAdvanced(false);
  }, [source, preset]);

  useEffect(() => {
    if (!showKey) return;
    const timer = setTimeout(() => setShowKey(false), 3000);
    return () => clearTimeout(timer);
  }, [showKey]);

  const isEdit = source !== null;
  const isFromPreset = preset !== null && !isEdit;
  const canSubmit = state.name.trim() !== '' && state.baseUrl.trim() !== '' && (isEdit || state.apiKey.trim() !== '');

  const removeModel = (index: number): void => {
    setState((current) => ({
      ...current,
      models: current.models.filter((_, idx) => idx !== index),
    }));
  };

  const markModelsEdited = (): void => {
    modelListEdited.current = true;
  };

  const addModel = (): void => {
    setState((current) => ({
      ...current,
      models: [...current.models, { id: '', displayName: '', contextWindow: null }],
    }));
  };

  const testMutation = useMutation({
    mutationFn: async (input: TestInput) => api.testSource(input.id),
    onSuccess: async (result, variables: TestInput) => {
      if (result.ok && variables.keepTable && modelListEdited.current) {
        try {
          await api.patchSource(variables.id, { models: variables.models });
        } catch {
          setErrorMessage('模型清单保存失败，请再点一次「保存并测试」');
        }
        setTestResult({ ok: true, message: '已连接，模型列表保留你当前的修改' });
        await queryClient.invalidateQueries({ queryKey: ['sources'] });
        return;
      }
      if (result.ok) {
        setTestResult({
          ok: true,
          message: variables.keepTable
            ? `已连接，${state.models.length} 个模型可用`
            : `已连接，返回 ${result.models.length} 个模型`,
        });
        if (!variables.keepTable) {
          modelListEdited.current = false;
          setState((current) => ({ ...current, models: result.models }));
        }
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
    testMutation.mutate({ id: savedId, keepTable: false, models: [] });
  };

  const testCurrent = async (currentId: string | null): Promise<void> => {
    const name = state.name.trim();
    const baseUrl = state.baseUrl.trim();
    const apiKey = state.apiKey.trim();
    const models = state.models.filter((model) => model.id.trim() !== '');
    const stale = Boolean(currentId) && currentId !== savedIdRef.current;
    const target = stale ? null : currentId;

    setSaving(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      let id: string;
      if (target) {
        await api.patchSource(target, { name, baseUrl, apiKey: apiKey === '' ? undefined : apiKey, models });
        id = target;
      } else {
        id = (await api.createSource({ presetKey: preset?.key, name, protocol: state.protocol, baseUrl, apiKey, models })).id;
      }
      savedIdRef.current = id;
      setSavedId(id);
      setErrorMessage(null);
      await queryClient.invalidateQueries({ queryKey: ['sources'] });
      testMutation.mutate({ id, keepTable: true, models });
    } catch (error) {
      setErrorMessage((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const busy = testMutation.isPending || saving;

  const keyPlaceholder = useMemo(() => {
    if (source?.maskedKey) return `已保存 ${source.maskedKey}（输入新值覆盖）`;
    return 'sk-...';
  }, [source]);

  const affectsSavedSource = !savedId || state.name.trim() !== source?.name || state.baseUrl.trim() !== source?.baseUrl;
  const dirtyNote = !savedId
    ? '点「保存并测试」才会保存这条来源。'
    : affectsSavedSource
      ? '地址或名称已修改，点「保存并测试」才会生效。'
      : '模型与密钥的修改会随「保存并测试」写入。';

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="配置模型来源">
      <div className="dialog source-form">
        <div className="source-form-header">
          <h3>{isEdit ? '编辑模型来源' : isFromPreset ? `配置 ${preset.label}` : '添加模型来源'}</h3>
          {isFromPreset && (
            <p className="source-form-subtitle">只需填入 API Key，其他已预填</p>
          )}
        </div>

        <div className="source-form-body">
          <label className="form-field">
            <span>名称</span>
            <input
              type="text"
              className="input"
              value={state.name}
              onChange={(event) => setState((s) => ({ ...s, name: event.target.value }))}
              placeholder="例如 Kimi for Coding"
              autoFocus={!isFromPreset}
            />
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
                autoFocus={isFromPreset}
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

          {showAdvanced || !isFromPreset ? (
            <>
              <label className="form-field">
                <span>协议</span>
                <select
                  className="select"
                  value={state.protocol}
                  disabled={isEdit}
                  onChange={(event) => setState((s) => ({ ...s, protocol: event.target.value as ProviderProtocol }))}
                >
                  {(Object.keys(PROTOCOL_LABELS) as ProviderProtocol[]).map((protocol) => (
                    <option key={protocol} value={protocol}>
                      {PROTOCOL_LABELS[protocol]}
                    </option>
                  ))}
                </select>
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
            </>
          ) : (
            <div className="form-field">
              <button
                type="button"
                className="btn btn-sm btn-link"
                onClick={() => setShowAdvanced(true)}
              >
                显示高级选项（协议、地址）
              </button>
            </div>
          )}

          <div className="form-field">
            <div className="model-table-head">
              <span>模型 {state.models.length > 0 ? `（${state.models.length}）` : ''}</span>
              <div className="row">
                <button type="button" className="btn btn-sm" onClick={() => { markModelsEdited(); addModel(); }}>
                  添加行
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!savedId || busy}
                  onClick={fetchModels}
                  title={savedId ? '调用 GET {baseUrl}/models' : '先保存来源'}
                >
                  {busy ? '获取中…' : '获取模型列表'}
                </button>
              </div>
            </div>
            {state.models.length === 0 ? (
              <p className="quiet-note">还没有模型。点击「添加行」手填，或保存后点「获取模型列表」。</p>
            ) : (
              <div className="model-list-compact">
                {state.models.map((model, index) => (
                  <div key={index} className="model-item-compact">
                    <span className="model-name">{model.displayName || model.id}</span>
                    <span className="model-id mono">{model.id}</span>
                    {showAdvanced && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="删除模型"
                        onClick={() => { markModelsEdited(); removeModel(index); }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="quiet-note">{dirtyNote}</p>

          {errorMessage ? <div className="error-box">{errorMessage}</div> : null}
          {testResult ? (
            <div className={testResult.ok ? 'hint-bar test-ok' : 'error-box'}>
              {testResult.ok ? '✓ ' : ''}
              {testResult.message}
            </div>
          ) : null}
        </div>

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => void onClose()} disabled={busy}>
            关闭
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSubmit || busy}
            onClick={() => void testCurrent(savedId)}
          >
            {busy ? '测试中…' : '保存并测试'}
          </button>
        </div>
      </div>
    </div>
  );
}
