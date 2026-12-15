import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProviderPreset, SourceSummary } from '@inkframe/shared';
import { api } from '../lib/api';
import { SourceForm } from './SourceForm';
import { SourceRow } from './SourceRow';

function ModelSkill() {
  const client = useQueryClient();
  const skill = useQuery({ queryKey: ['model-skill'], queryFn: async () => (await window.inkframe?.modelSkill?.()) ?? null, retry: false });
  const [copy, setCopy] = useState<'idle' | 'ok' | 'manual'>('idle');
  const reload = useMutation({
    mutationFn: async () => {
      const sources = await api.listSources();
      client.setQueryData(['sources'], sources);
      await Promise.all(['presets', 'default-model'].map((key) => client.invalidateQueries({ queryKey: [key] }, { throwOnError: true })));
      return sources.length;
    },
  });
  const prompt = skill.data?.path
    ? `请为本机墨构 INKFRAME 导入模型。先读取本机「${skill.data.path}」，按 inkframe-model-config Skill 操作。在该文件所在目录用 Node.js 22+ 运行 scripts/inkframe-models.mjs，每次显式指定 --dir "${skill.data.configDir}"。先确认供应商、默认模型和本机密钥来源，未经确认不要更改已有配置。不要让我把 API Key 发到聊天里，不要输出密钥。保留其他来源，校验模型列表，完成后告诉我导入结果，并提醒我在墨构点击「重新读取配置」。`
    : '';
  const copyPrompt = async () => {
    try { await navigator.clipboard.writeText(prompt); setCopy('ok'); }
    catch { setCopy('manual'); }
  };
  return (
    <section className="panel settings-section model-skill" aria-label="用 Agent 导入模型">
      <div className="settings-row">
        <h2>用 Agent 导入模型</h2>
        <button type="button" className="btn" disabled={!prompt} onClick={() => void copyPrompt()}>复制给 Agent 的指令</button>
        <button type="button" className="btn-text" disabled={reload.isPending} onClick={() => reload.mutate()}>{reload.isPending ? '正在读取…' : '重新读取配置'}</button>
      </div>
      <p>把指令粘贴给能访问本机文件的 Agent。它会读取内置 Skill，确认供应商和默认模型。完成后点「重新读取配置」。</p>
      <p className="meta">Skill 会将密钥明文保存在本机 models.json。请勿在聊天中发送密钥。需要系统安全存储时，请用「添加供应商」。</p>
      {prompt ? <>
        {copy === 'ok' ? <p role="status">已复制，粘贴到本机 Agent 的对话中即可。</p> : null}
        {copy === 'manual' ? <p role="alert" className="field-error">无法访问剪贴板，请手动复制下方指令。</p> : null}
        <details open={copy === 'manual' || undefined}>
          <summary>查看指令及本机路径</summary>
          <textarea className="input mono" aria-label="Agent 指令" readOnly value={prompt} onFocus={(event) => event.target.select()} />
        </details>
      </> : !skill.isLoading ? <p className="field-error" role="alert">未找到内置 Skill，请使用完整桌面版，或手动添加供应商。</p> : null}
      {reload.isSuccess ? <p role="status">已重新读取，当前共 {reload.data} 个来源。若缺少新模型，请核对指令中的目录和密钥。</p> : null}
      {reload.isError ? <p role="alert" className="field-error">读取失败，请检查 models.json 格式后重试。</p> : null}
    </section>
  );
}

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
          <p>手动添加供应商，或让本机 Agent 导入模型。</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => openNew(null)}>
          添加供应商
        </button>
      </div>

      <ModelSkill />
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
            <p>从下方预设开始，或者添加自定义 OpenAI 兼容端点。也可以使用上方的 Agent 指令。</p>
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
