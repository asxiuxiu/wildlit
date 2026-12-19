import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Appearance, ModelRef } from '@inkframe/shared';
import { api } from '../lib/api';
import { useSettings } from '../lib/useSettings';
import { TypographyPopover } from '../reader/TypographyPopover';
import { Icon } from '../workbench/Icon';
import { useUi } from '../store';
import { MediaSettingsButton } from '../studio/MediaProfiles';
import { LensStatsPage } from './LensStatsPage';
import { SourcesPage } from './SourcesPage';
import { SyncPage } from './SyncPage';
import { BackupPage, DataPage, ExportPage, PrivacyPage } from './WorkspacePages';
import { UpdatePage } from './UpdatePage';

const PAGES = [
  { key: 'ai', label: 'AI 与模型', icon: 'model' },
  { key: 'appearance', label: '外观', icon: 'sun' },
  { key: 'reading', label: '阅读排版', icon: 'library' },
  { key: 'sync', label: '同步', icon: 'sync' },
  { key: 'data', label: '数据', icon: 'data' },
  { key: 'backup', label: '备份与恢复', icon: 'records' },
  { key: 'export', label: '导出与导入', icon: 'import' },
  { key: 'privacy', label: '诊断与隐私', icon: 'privacy' },
  { key: 'update', label: '关于与更新', icon: 'info' },
] as const;
export type SettingsPageKey = (typeof PAGES)[number]['key'];

const STORAGE_KEY = 'inkframe:settings:page';
/** 从别处（状态栏的同步指示）跳到某一页 */
export const SETTINGS_PAGE_EVENT = 'inkframe:settings-page';

export function openSettingsPage(page: SettingsPageKey): void {
  window.localStorage.setItem(STORAGE_KEY, page);
  window.dispatchEvent(new CustomEvent(SETTINGS_PAGE_EVENT, { detail: page }));
}
const isPage = (value: string | null): value is SettingsPageKey => PAGES.some((page) => page.key === value);

export function SettingsPage() {
  const [compact, setCompact] = useState(() => window.innerWidth < 960);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 959px)');
    const update = () => setCompact(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [page, setPage] = useState<SettingsPageKey>(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isPage(saved) ? saved : 'ai';
  });
  useEffect(() => {
    document.querySelector('.settings-nav-item[aria-selected="true"]')?.scrollIntoView({ block:'nearest', inline:'nearest' });
  }, [compact, page]);
  const setStatus = useUi((state) => state.setStatus);
  useEffect(() => { setStatus({ left: '本地工作区 · 已保存' }); }, [setStatus]);
  const choose = (next: SettingsPageKey): void => { window.localStorage.setItem(STORAGE_KEY, next); setPage(next); };
  useEffect(() => {
    const listener = (event: Event): void => { const next = (event as CustomEvent<string>).detail; if (isPage(next)) setPage(next); };
    window.addEventListener(SETTINGS_PAGE_EVENT, listener);
    return () => window.removeEventListener(SETTINGS_PAGE_EVENT, listener);
  }, []);
  return (
    <div className="settings-layout" data-testid="settings-page">
      <nav className="settings-nav" role="tablist" aria-label="设置分区" aria-orientation={compact ? 'horizontal' : 'vertical'}
        onKeyDown={(event) => {
          if (!['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const index = PAGES.findIndex((item) => item.key === page);
          const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
          const next = PAGES[event.key === 'Home' ? 0 : event.key === 'End' ? PAGES.length - 1 : (index + step + PAGES.length) % PAGES.length]!;
          choose(next.key);
          (event.currentTarget.querySelector(`[data-page="${next.key}"]`) as HTMLElement | null)?.focus();
        }}>
        <span className="settings-nav-title">设置</span>
        {PAGES.map((item) => (
          <button key={item.key} type="button" role="tab" data-page={item.key} aria-selected={page === item.key} tabIndex={page === item.key ? 0 : -1} className="settings-nav-item" onClick={() => choose(item.key)} data-testid={`settings-page-${item.key}`}><Icon name={item.icon} />{item.label}</button>
        ))}
      </nav>
      <div className="settings-content" role="tabpanel" aria-label={PAGES.find(item => item.key === page)?.label} key={page}>
        {page === 'ai' ? <AiPage /> : null}
        {page === 'appearance' ? <AppearancePage /> : null}
        {page === 'reading' ? <ReadingPage /> : null}
        {page === 'sync' ? <SyncPage /> : null}
        {page === 'data' ? <DataPage /> : null}
        {page === 'backup' ? <BackupPage /> : null}
        {page === 'export' ? <ExportPage /> : null}
        {page === 'update' ? <UpdatePage onBackup={() => choose('backup')} /> : null}
        {page === 'privacy' ? <PrivacyPage /> : null}
      </div>
    </div>
  );
}

function AiPage() {
  const [tab, setTab] = useState<'models' | 'lens'>(() => (window.localStorage.getItem('inkframe:settings:tab') === 'lens' ? 'lens' : 'models'));
  const choose = (next: 'models' | 'lens'): void => { window.localStorage.setItem('inkframe:settings:tab', next); setTab(next); };
  return (
    <>
      <div className="settings-tabs" role="tablist" aria-label="AI 设置">
        <button type="button" role="tab" aria-selected={tab === 'models'} className="inspector-tab" onClick={() => choose('models')} data-testid="settings-tab-models">模型来源</button>
        <button type="button" role="tab" aria-selected={tab === 'lens'} className="inspector-tab" onClick={() => choose('lens')} data-testid="settings-tab-lens">拆法审阅</button>
      </div>
      {tab === 'models' ? <>
        <MediaSettingsButton className="media-setup-link">
          <Icon name="frames" />图像与视频服务<span>配置生成模型和 MCP 工具</span><Icon name="right" />
        </MediaSettingsButton>
        <ModelSettings />
      </> : <LensStatsPage />}
    </>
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

  const current = defaultModel.data;
  // 本机配置可直接指定默认模型，即使尚未在界面里做连通测试也应显示当前值。
  const availableSources = (sources.data ?? []).filter((s) => s.lastTest?.ok || (s.hasDevKey && s.id === current?.sourceId));
  const currentValue = current ? `${current.sourceId}::${current.modelId}` : '';

  return (
    <div className="settings-stack">
      <SourcesPage />

      <div className="page settings-default-model">
        <div className="page-heading">
          <div>
            <h1>默认模型</h1>
            <p>分析、讨论与方法建议默认使用这里选择的来源与模型。</p>
          </div>
        </div>
        <section className="panel">
          <div className="panel-head">
            <span>默认使用的模型</span>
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

function ChoiceCards<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: Array<{ key: T; label: string; note: string }>; onChange: (value: T) => void; testId: string }) {
  return (
    <div className="choice-cards" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.key} type="button" role="radio" aria-checked={value === option.key} className="choice-card" onClick={() => onChange(option.key)} data-testid={`${testId}-${option.key}`}>
          <span>{option.label}</span><span className="meta">{option.note}</span>
        </button>
      ))}
    </div>
  );
}

/** 外观：明暗、密度、减少动效；只写根元素属性，不重置任何工作现场 */
function AppearancePage() {
  const { settings, update } = useSettings();
  const appearance: Appearance = { density: 'comfortable', reduceMotion: 'system', ...settings.appearance };
  return (
    <section className="panel settings-section" aria-label="外观">
      <h2>明暗</h2>
      <ChoiceCards label="明暗" value={settings.theme} onChange={(theme) => update({ theme })} testId="theme" options={[{ key: 'light', label: '浅色', note: '白色工作区' }, { key: 'dark', label: '深色', note: '暖灰工作区' }]} />
      <h2>密度</h2>
      <ChoiceCards label="密度" value={appearance.density} onChange={(density) => update({ appearance: { density } })} testId="density" options={[{ key: 'comfortable', label: '舒适', note: '控件 32px' }, { key: 'compact', label: '紧凑', note: '控件 28px，正文不变' }]} />
      <h2>动效</h2>
      <ChoiceCards label="动效" value={appearance.reduceMotion} onChange={(reduceMotion) => update({ appearance: { reduceMotion } })} testId="motion" options={[{ key: 'system', label: '跟随系统', note: '系统开了「减少动态效果」就静态' }, { key: 'reduce', label: '减少动效', note: '全部静态' }, { key: 'full', label: '正常', note: '80–200ms 过渡' }]} />
      <p className="meta">切换不会重置章节、滚动、选中、图谱视口、运行或草稿。</p>
    </section>
  );
}

/** 阅读排版：与阅读页右侧同一套控件，实时预览 */
function ReadingPage() {
  const { settings, update } = useSettings();
  return (
    <div className="settings-columns">
      <section className="panel settings-section" aria-label="阅读排版">
        <h2>阅读排版</h2>
        <p>字号、行高、栏宽、纸张色只影响阅读正文，独立于工作台明暗。</p>
        <TypographyPopover typography={settings.typography} onChange={(next) => update({ typography: next })} />
      </section>
      <section className="panel reader-scroll settings-preview" aria-label="预览">
        <div className="reader-page"><p className="heading">预览</p><p>　　夜色压下来的时候，他嘴里全是铁锈味。远处有人在数数，一声，又一声，像是在数着什么。</p></div>
      </section>
    </div>
  );
}
