import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProviderPreset, SourceSummary } from '@inkframe/shared';
import { api } from '../lib/api';
import { SourceForm } from './SourceForm';
import { SourceRow } from './SourceRow';

export function SourcesPage() {
  const queryClient = useQueryClient();
  const presets = useQuery({ queryKey: ['presets'], queryFn: api.listPresets });
  const sources = useQuery({ queryKey: ['sources'], queryFn: api.listSources });
  const [editing, setEditing] = useState<SourceSummary | 'new' | null>(null);
  const [draft, setDraft] = useState<ProviderPreset | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteSource(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['sources'] });
    },
  });

  const openNew = (preset: ProviderPreset | null): void => {
    setDraft(preset);
    setEditing('new');
  };

  const closeForm = async (): Promise<void> => {
    setEditing(null);
    setDraft(null);
    await queryClient.invalidateQueries({ queryKey: ['sources'] });
  };

  return (
    <div className="page settings-page">
      <div className="page-heading">
        <div>
          <h1>模型来源</h1>
          <p>选择供应商，填入自己的 API Key。密钥只保存到本机系统安全存储。</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => openNew(null)}>
          添加供应商
        </button>
      </div>

      <section className="panel sources-panel">
        <div className="panel-head">
          <span>已配置的来源</span>
          <span className="meta">{sources.data?.length ?? 0} 个</span>
        </div>
        {sources.isLoading ? (
          <div className="list-skeleton">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="skeleton" style={{ width: `${60 + index * 8}%` }} />
            ))}
          </div>
        ) : sources.isError ? (
          <div className="empty">
            <h2>加载失败</h2>
            <p className="mono meta">{(sources.error as Error).message}</p>
            <button type="button" className="btn" onClick={() => sources.refetch()}>
              重试
            </button>
          </div>
        ) : (sources.data?.length ?? 0) === 0 ? (
          <div className="empty sources-empty">
            <h2>还没有模型来源</h2>
            <p>从下方预设开始，或者添加自定义 OpenAI 兼容端点。也可以在应用数据目录的 <span className="mono">models.json</span> 里写好预设和密钥，重启后自动导入。</p>
          </div>
        ) : (
          <ul className="source-list">
            {sources.data!.map((source) => (
              <SourceRow
                key={source.id}
                source={source}
                onEdit={() => setEditing(source)}
                onRemove={() => remove.mutate(source.id)}
                removing={remove.isPending && remove.variables === source.id}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="panel presets-panel">
        <div className="panel-head">
          <span>供应商预设</span>
          <span className="meta">只显示已支持的协议</span>
        </div>
        <div className="preset-grid">
          {(presets.data ?? []).map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="preset-chip"
              onClick={() => openNew(preset)}
            >
              <span className="preset-label">{preset.label}</span>
              <span className="preset-meta meta">{preset.models.length} 个模型</span>
            </button>
          ))}
          <button type="button" className="preset-chip preset-chip-custom" onClick={() => openNew(null)}>
            <span className="preset-label">自定义</span>
            <span className="preset-meta meta">OpenAI 兼容</span>
          </button>
        </div>
      </section>

      {editing ? (
        <SourceForm
          source={editing === 'new' ? null : editing}
          preset={draft}
          onClose={closeForm}
        />
      ) : null}
    </div>
  );
}
