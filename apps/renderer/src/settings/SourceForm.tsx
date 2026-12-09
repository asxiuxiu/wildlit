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
  /** true 表示「保存并测试」，不替换模型表；false 表示「获取模型列表」 */
  keepTable: boolean;
  /** 「保存并测试」时用户当前编辑的模型清单 */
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
  'openai-chat': 'openai-chat',
  'anthropic-chat': 'anthropic-chat',
};

function initFrom(source: SourceSummary | null, preset: ProviderPreset | null): FormState {
  // 新建来源时若有预设，预设优先：保存后若连续点「保存并测试」，不应把列表刷回预设自带的模型。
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
  const savedIdRef = useRef<string | null>(source?.id ?? null);
  const modelListEdited = useRef(false);

  useEffect(() => {
    setState(initFrom(source, preset));
    setSavedId(source?.id ?? null);
    savedIdRef.current = source?.id ?? null;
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
    // 第二参数是 mutationFn 的入参；第三参数才是 mutate() 传入的对象
    onSuccess: async (result, variables: TestInput) => {
      if (result.ok && variables.keepTable && modelListEdited.current) {
        // 「保存并测试」不动模型表；连通成功后把用户正在编辑的清单写回去，避免被拉回的清单覆盖。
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
            ? `已连接，模型列表保留你当前的 ${state.models.length} 个模型`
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

  /** 用当前表单里的地址与密钥测一次；尚未保存或改了地址/密钥时，先把这组配置存下来。 */
  const testCurrent = async (currentId: string | null): Promise<void> => {
    const name = state.name.trim();
    const baseUrl = state.baseUrl.trim();
    const apiKey = state.apiKey.trim();
    const models = state.models.filter((model) => model.id.trim() !== '');
    // 组件在保存后被重建过（编辑时列表刷新）就丢掉旧 id，按当前表单重新建；否则按当前表单更新。
    const stale = Boolean(currentId) && currentId !== savedIdRef.current;
    const target = stale ? null : currentId;

    // 先让「测试中…」渲染出来，再发请求，避免按钮瞬间不可点导致连点/重复提交
    setSaving(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      let id: string;
      if (target) {
        await api.patchSource(target, { name, baseUrl, apiKey: apiKey === '' ? undefined : apiKey, models });
        id = target;
      } else {
        id = (await api.createSource({ name, protocol: state.protocol, baseUrl, apiKey, models })).id;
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
            {(Object.keys(PROTOCOL_LABELS) as ProviderProtocol[]).map((protocol) => (
              <option key={protocol} value={protocol}>
                {PROTOCOL_LABELS[protocol]}
              </option>
            ))}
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
                        onChange={(event) => {
                          markModelsEdited();
                          updateModel(index, { id: event.target.value });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        className="input"
                        value={model.displayName}
                        onChange={(event) => {
                          markModelsEdited();
                          updateModel(index, { displayName: event.target.value });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        className="input mono"
                        value={model.contextWindow ?? ''}
                        placeholder="未知"
                        onChange={(event) => {
                          markModelsEdited();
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
                        onClick={() => { markModelsEdited(); removeModel(index); }}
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

        <p className="quiet-note">{dirtyNote}</p>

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
            onClick={() => void testCurrent(savedId)}
          >
            {busy ? '测试中…' : '保存并测试'}
          </button>
        </div>
      </div>
    </div>
  );
}
