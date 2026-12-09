import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ModelRef } from '@inkframe/shared';
import { api } from '../lib/api';
import { useState } from 'react';
import { LensStatsPage } from './LensStatsPage';
import { SourcesPage } from './SourcesPage';

type SettingsTab = 'models' | 'lens';

export function SettingsPage() {
  const [tab, setTab] = useState<SettingsTab>(() => (window.localStorage.getItem('inkframe:settings:tab') === 'lens' ? 'lens' : 'models'));
  const choose = (next: SettingsTab): void => { window.localStorage.setItem('inkframe:settings:tab', next); setTab(next); };
  return (
    <div className="settings-shell">
      <div className="settings-tabs" role="tablist" aria-label="设置分区">
        <button type="button" role="tab" aria-selected={tab === 'models'} className="inspector-tab" onClick={() => choose('models')} data-testid="settings-tab-models">模型</button>
        <button type="button" role="tab" aria-selected={tab === 'lens'} className="inspector-tab" onClick={() => choose('lens')} data-testid="settings-tab-lens">镜头</button>
      </div>
      <div className="settings-scroll">{tab === 'models' ? <ModelSettings /> : <LensStatsPage />}</div>
    </div>
  );
}

function ModelSettings() {
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ['sources'], queryFn: api.listSources });
  const defaultModel = useQuery({ queryKey: ['default-model'], queryFn: api.getDefaultModel });

  const update = useMutation({
    mutationFn: (ref: ModelRef | null) => api.putDefaultModel(ref),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['default-model'] });
    },
  });

  const availableSources = (sources.data ?? []).filter((s) => s.lastTest?.ok);
  const current = defaultModel.data;
  const currentValue = current ? `${current.sourceId}::${current.modelId}` : '';

  return (
    <div className="settings-stack">
      <SourcesPage />

      <div className="page settings-default-model">
        <div className="page-heading">
          <div>
            <h1>默认模型</h1>
            <p>开始分析前会使用这里选择的来源与模型。</p>
          </div>
        </div>
        <section className="panel">
          <div className="panel-head">
            <span>分析时使用的模型</span>
            {current ? <span className="badge" data-tone="ok">已设置</span> : <span className="badge">未设置</span>}
          </div>
          {availableSources.length === 0 ? (
            <div className="empty">
              <h2>还没有可用的模型来源</h2>
              <p>先在上方添加一个供应商，并通过连通测试。</p>
            </div>
          ) : (
            <div className="default-model-body">
              <label className="form-field">
                <span>来源 / 模型</span>
                <select
                  className="select"
                  value={currentValue}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === '') {
                      update.mutate(null);
                      return;
                    }
                    const [sourceId, modelId] = value.split('::');
                    if (sourceId && modelId) update.mutate({ sourceId, modelId });
                  }}
                >
                  <option value="">不设置默认模型</option>
                  {availableSources.map((source) => (
                    <optgroup key={source.id} label={source.name}>
                      {source.models.map((model) => (
                        <option key={model.id} value={`${source.id}::${model.id}`}>
                          {model.displayName}（{model.id}）
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              {current ? (
                <p className="quiet-note">
                  当前：{availableSources.find((s) => s.id === current.sourceId)?.name ?? current.sourceId} /{' '}
                  {current.modelId}
                </p>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
