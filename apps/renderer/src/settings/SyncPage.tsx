import { useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ERROR_MESSAGES, type ErrorCode, SYNC_PASSPHRASE_MIN, type SyncBook, type SyncProxy, type SyncStatus } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api, ApiError, openExternal } from '../lib/api';
import { relativeTime } from '../lib/format';

/**
 * 同步（docs/design/SYNC.md 第二节）：没开启时是三步向导（连接 GitHub → 选择仓库 → 同步口令），
 * 开启后是管理页：状态、设置、云端的书、设备、记录、口令与恢复码、断开与重置。
 */

function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return '操作失败，请重试';
  if (error.message !== error.code) return error.message;
  return ERROR_MESSAGES[error.code as ErrorCode] ?? '操作失败，请重试';
}

export function useSyncStatus() {
  return useQuery({
    queryKey: ['sync-status'],
    queryFn: api.syncStatus,
    retry: false,
    refetchInterval: (query) => (query.state.data?.phase === 'authorizing' || query.state.data?.state === 'syncing' ? 1500 : 15_000),
  });
}

/** 状态栏与管理页共用的一句话状态 */
export function syncLabel(status: SyncStatus): string {
  if (status.phase !== 'ready') return '同步未完成设置';
  switch (status.state) {
    case 'syncing': return '同步中…';
    case 'offline': return '等待网络';
    case 'needs_auth':
    case 'needs_passphrase':
    case 'upgrade_required':
    case 'error': return '同步需要处理';
    default: return status.lastOkAt ? `已同步 · ${relativeTime(status.lastOkAt)}` : '已开启同步';
  }
}

export function SyncPage() {
  const status = useSyncStatus();
  const [recovery, setRecovery] = useState<string | null>(null);
  if (status.isLoading) return <section className="panel settings-section" aria-label="同步"><h2>多设备同步</h2><div className="skeleton" style={{ width: '60%' }} /><div className="skeleton" style={{ width: '40%' }} /></section>;
  if (status.error || !status.data) return <section className="panel settings-section" aria-label="同步"><h2>多设备同步</h2><p className="field-error" role="alert">读取同步状态失败：{errorText(status.error)}</p><button type="button" className="btn" onClick={() => void status.refetch()}>重试</button></section>;
  const data = status.data;
  if (recovery) return <RecoveryReveal code={recovery} onDone={() => setRecovery(null)} />;
  if (data.phase === 'ready') return <ManageView status={data} onRecovery={setRecovery} />;
  return <Wizard status={data} onRecovery={setRecovery} />;
}

function useRefresh() {
  const queryClient = useQueryClient();
  return (next?: SyncStatus): void => {
    if (next) queryClient.setQueryData(['sync-status'], next);
    void queryClient.invalidateQueries({ queryKey: ['sync-status'] });
  };
}

/* ---------- 向导 ---------- */

function Wizard({ status, onRecovery }: { status: SyncStatus; onRecovery: (code: string) => void }) {
  const [review, setReview] = useState(false);
  const stepIndex = review || status.phase === 'off' || status.phase === 'authorizing' ? 1 : status.phase === 'choose_repo' ? 2 : 3;
  return (
    <section className="panel settings-section sync-wizard" aria-label="开启同步" data-testid="sync-wizard">
      <h2>多设备同步</h2>
      <p>把书、分析、讨论、积累、构思和方法同步到你自己的 GitHub 私有仓库。每个文件都先在本机加密，GitHub 和墨构都看不到内容。模型来源与 API Key 不同步。</p>
      <ol className="sync-steps" aria-label="步骤">
        {['连接 GitHub', '选择仓库', '同步口令'].map((label, index) => <li key={label} data-current={index + 1 === stepIndex} data-done={index + 1 < stepIndex}>{index + 1}. {label}</li>)}
      </ol>
      {stepIndex === 1 ? <ConnectStep status={status} onContinue={() => setReview(false)} /> : null}
      {stepIndex === 2 ? <RepoStep status={status} onBack={() => setReview(true)} /> : null}
      {stepIndex === 3 ? <KeyStep status={status} onRecovery={onRecovery} /> : null}
    </section>
  );
}

function ConnectStep({ status, onContinue }: { status: SyncStatus; onContinue?: () => void }) {
  const refresh = useRefresh();
  const [advanced, setAdvanced] = useState(!status.methods.device);
  const start = useMutation({ mutationFn: api.syncStartDeviceAuth, onSuccess: (next) => { refresh(next); onContinue?.(); } });
  const cancel = useMutation({ mutationFn: api.syncCancelAuth, onSuccess: refresh });
  if (status.auth) {
    return (
      <div className="sync-auth" data-testid="sync-auth">
        <p>在 GitHub 页面上输入这个验证码，确认后这里会自动进入下一步：</p>
        <p className="sync-code mono" data-testid="sync-user-code">{status.auth.userCode}</p>
        <div className="settings-row">
          <button type="button" className="btn btn-primary" onClick={() => void openExternal(status.auth!.verificationUri)}>打开 GitHub</button>
          <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(status.auth!.userCode)}>复制验证码</button>
          <button type="button" className="btn-text" onClick={() => cancel.mutate()}>取消</button>
        </div>
        {status.auth.error ? <p className="field-error" role="alert">{status.auth.error} <button type="button" className="btn-text" onClick={() => start.mutate()}>重新开始</button></p> : <p className="meta" role="status">等待你在 GitHub 上确认…（验证码 {new Date(status.auth.expiresAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 过期）</p>}
      </div>
    );
  }
  return (
    <div className="sync-stack">
      {status.phase === 'choose_repo' ? (
        <div className="settings-row">
          <span>已连接 @{status.account?.login}</span>
          <button type="button" className="btn btn-primary" onClick={onContinue}>继续选择仓库</button>
          <span className="meta">也可以在下方更换授权。</span>
        </div>
      ) : null}
      {status.methods.device ? (
        <div className="settings-row">
          <button type="button" className="btn btn-primary" disabled={start.isPending} onClick={() => start.mutate()} data-testid="sync-connect">{start.isPending ? '正在连接…' : '连接 GitHub'}</button>
          <button type="button" className="btn-text" onClick={() => setAdvanced(!advanced)}>{advanced ? '收起高级选项' : '高级：使用个人访问令牌'}</button>
        </div>
      ) : <p className="meta">这个版本没有配置 GitHub App，请使用细粒度个人访问令牌。</p>}
      {start.error ? <p className="field-error" role="alert">{errorText(start.error)}</p> : null}
      {advanced ? <TokenForm onContinue={onContinue} /> : null}
    </div>
  );
}

function TokenForm({ onContinue }: { onContinue?: () => void }) {
  const refresh = useRefresh();
  const [token, setToken] = useState('');
  const submit = useMutation({ mutationFn: () => api.syncUseToken(token), onSuccess: (next) => { setToken(''); refresh(next); onContinue?.(); } });
  return (
    <form className="sync-stack" onSubmit={(event) => { event.preventDefault(); if (token.trim().length >= 20) submit.mutate(); }}>
      <p className="meta">
        先在 GitHub 创建私有仓库，再新建细粒度个人访问令牌，选中该仓库并授予 Contents 读写权限。
        <button type="button" className="btn-text" onClick={() => void openExternal('https://github.com/new?name=inkframe-sync&visibility=private')}>去 GitHub 建仓</button>
        <button type="button" className="btn-text" onClick={() => void openExternal('https://github.com/settings/personal-access-tokens/new')}>去 GitHub 新建令牌</button>
      </p>
      <label className="form-field">
        <span>个人访问令牌</span>
        <input className="input mono" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} placeholder="github_pat_…" data-testid="sync-token" />
      </label>
      <div className="settings-row">
        <button type="submit" className="btn btn-primary" disabled={submit.isPending || token.trim().length < 20} data-testid="sync-token-submit">{submit.isPending ? '正在验证…' : '使用这个令牌'}</button>
        <span className="meta">令牌保存在系统安全存储里，不进数据库、备份和日志。</span>
      </div>
      {submit.error ? <p className="field-error" role="alert">{errorText(submit.error)}</p> : null}
    </form>
  );
}
function RepoStep({ status, onBack }: { status: SyncStatus; onBack: () => void }) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const login = status.account?.login;
  const repos = useQuery({ queryKey: ['sync-repos', login], queryFn: api.syncRepos, retry: false, gcTime: 0 });
  const [creating, setCreating] = useState(false);
  const [existing, setExisting] = useState('inkframe-sync');
  const [name, setName] = useState<string | null>(null);
  const available = repos.data?.repos.filter((repo) => repo.private && repo.writable) ?? [];
  const newName = name ?? repos.data?.suggestedName ?? 'inkframe-sync';
  const fullName = existing.includes('/') ? existing.trim() : login + '/' + existing.trim();
  const valid = creating ? /^[A-Za-z0-9._-]{1,100}$/.test(newName) : /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName);
  const submit = useMutation({
    mutationFn: (target: string) => creating ? api.syncCreateRepo(target) : api.syncSelectRepo(target),
    onSuccess: (result) => {
      queryClient.setQueryData(['sync-has-data', result.repo.fullName], result.hasData);
      refresh({ ...status, phase: 'needs_key', repo: result.repo });
    },
  });
  const busy = submit.isPending;
  const accessError = submit.error instanceof ApiError && submit.error.code === 'SYNC_REPO_ACCESS';
  return (
    <div className="sync-stack repo-picker" data-testid="sync-repos">
      <div className="settings-row">
        <button type="button" className="btn-text" disabled={busy} onClick={onBack}>← 上一步</button>
        <span className="meta">已连接 @{login}</span>
      </div>
      <div className="repo-modes">
        {['使用已有仓库', '新建私有仓库'].map((label, i) => (
          <button type="button" key={label} aria-pressed={creating === Boolean(i)} disabled={busy}
            onClick={() => { setCreating(Boolean(i)); submit.reset(); }}>{label}</button>
        ))}
      </div>
      <form className="sync-stack" onSubmit={(event) => { event.preventDefault(); if (valid && !busy) submit.mutate(creating ? newName : fullName); }}>
        <label className="form-field">
          <span>{creating ? '新仓库名' : '私有仓库名，也可填写 用户名/仓库名'}</span>
          <input className="input mono" disabled={busy} value={creating ? newName : existing}
            data-testid={creating ? 'sync-new-repo-name' : 'sync-existing-repo-name'}
            onChange={(event) => { submit.reset(); if (creating) setName(event.target.value); else setExisting(event.target.value); }} />
        </label>
        {valid ? <p className="meta">{creating ? '将在 GitHub 新建' : '将检查'} <span className="mono">{creating ? login + '/' + newName : fullName}</span>{creating ? '。已有同步数据请切换到「使用已有仓库」。' : ' 的访问权限和同步数据，不会新建仓库。'}</p>
          : <p className="field-error">请填写有效的仓库名，仅支持字母、数字、点、下划线和短横线。</p>}
        <div className="settings-row">
          <button className="btn btn-primary" disabled={busy || !valid} data-testid={creating ? 'sync-create-repo' : 'sync-use-repo'}>
            {busy ? (creating ? '正在新建…' : '正在检查…') : creating ? '新建并继续' : '检查并继续'}
          </button>
          {creating ? <button type="button" className="btn-text" onClick={() => void openExternal('https://github.com/new?visibility=private&name=' + encodeURIComponent(newName))}>在 GitHub 上新建</button> : null}
        </div>
        {submit.error ? <p role="alert" className="field-error">{accessError && creating ? '当前授权无法完成建仓或读取，请在 GitHub 确认仓库是否已创建，并授权访问。' : errorText(submit.error)}{accessError && !creating ? '。请核对仓库名、私有状态和授权范围。' : null}</p> : null}
      </form>
      {!creating ? <div className="sync-stack repo-list">
        <div className="settings-row">
          <h3>可写的私有仓库</h3>
          <button type="button" className="btn-text" disabled={repos.isFetching || busy} onClick={() => void repos.refetch()}>{repos.isFetching ? '正在读取…' : '刷新列表'}</button>
        </div>
        {repos.error ? <p role="alert" className="field-error">列表读取失败：{errorText(repos.error)}。仍可在上方输入仓库名。</p> : null}
        {repos.data && !available.length ? <p className="meta">当前授权下没有可用的私有仓库。公开或只读仓库已隐藏。</p> : null}
        {available.length ? <ul className="backup-list">{available.map((repo) => (
          <li key={repo.fullName} className="backup-row">
            <span className="backup-row-name mono">{repo.fullName}</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setExisting(repo.fullName); submit.mutate(repo.fullName); }} data-testid={`sync-pick-${repo.fullName}`}>使用此仓库</button>
          </li>
        ))}</ul> : null}
        <p className="meta">找不到仓库？{status.installUrl ? '授权墨构访问该仓库后刷新列表。' : '在令牌设置中选中该仓库，授予 Contents 读写权限后刷新。更换令牌请返回上一步。'}
          <button type="button" className="btn-text" onClick={() => void openExternal(status.installUrl ?? 'https://github.com/settings/personal-access-tokens')}>{status.installUrl ? '管理仓库授权' : '管理 GitHub 令牌'}</button>
        </p>
      </div> : <p className="meta">如果令牌仅授权已有仓库，请在 GitHub 上建好私有仓库并更新授权，再切回「使用已有仓库」。</p>}
    </div>
  );
}

function KeyStep({ status, onRecovery }: { status: SyncStatus; onRecovery: (code: string) => void }) {
  const refresh = useRefresh();
  const back = useMutation({ mutationFn: api.syncBackToRepos, onSuccess: refresh });
  const saving = useIsMutating({ mutationKey: ['sync-key'] }) > 0;
  const probe = useQuery({
    queryKey: ['sync-has-data', status.repo?.fullName],
    queryFn: async () => (await api.syncSelectRepo(status.repo!.fullName)).hasData,
    enabled: Boolean(status.repo), retry: false, staleTime: Infinity, gcTime: 0,
  });
  return (
    <div className="sync-stack">
      <div className="settings-row">
        <button type="button" className="btn-text" disabled={saving || back.isPending || probe.isFetching} onClick={() => back.mutate()}>← 上一步</button>
        <span className="meta">仓库：<span className="mono">{status.repo?.fullName}</span></span>
      </div>
      {back.error || probe.error ? <p className="field-error" role="alert">{errorText(back.error ?? probe.error)}</p> : null}
      {probe.isFetching ? <p role="status">正在检查同步数据…</p> : null}
      {!back.isPending && probe.data === false ? <SetupForm onRecovery={onRecovery} /> : null}
      {!back.isPending && probe.data === true ? <UnlockForm /> : null}
    </div>
  );
}

function SetupForm({ onRecovery }: { onRecovery: (code: string) => void }) {
  const refresh = useRefresh();
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const setup = useMutation({ mutationKey: ['sync-key'], mutationFn: () => api.syncSetup(first), onSuccess: (result) => { onRecovery(result.recoveryCode); refresh(); } });
  const tooShort = first.length > 0 && first.length < SYNC_PASSPHRASE_MIN;
  const mismatch = second.length > 0 && first !== second;
  return (
    <form className="sync-stack" onSubmit={(event) => { event.preventDefault(); if (!tooShort && !mismatch && first.length >= SYNC_PASSPHRASE_MIN) setup.mutate(); }}>
      <p>设置同步口令。其他设备加入时要输入它。<strong>忘记口令又丢了恢复码，云端数据就无法恢复。</strong></p>
      <label className="form-field"><span>同步口令（至少 {SYNC_PASSPHRASE_MIN} 位）</span><input className="input" type="password" autoComplete="new-password" value={first} onChange={(event) => setFirst(event.target.value)} data-testid="sync-pass-1" /></label>
      <label className="form-field"><span>再输入一次</span><input className="input" type="password" autoComplete="new-password" value={second} onChange={(event) => setSecond(event.target.value)} data-testid="sync-pass-2" /></label>
      {tooShort ? <p className="field-error">口令至少 {SYNC_PASSPHRASE_MIN} 位</p> : null}
      {mismatch ? <p className="field-error">两次输入不一致</p> : null}
      <div className="settings-row"><button type="submit" className="btn btn-primary" disabled={setup.isPending || first.length < SYNC_PASSPHRASE_MIN || first !== second} data-testid="sync-setup">{setup.isPending ? '正在生成密钥…' : '设置口令'}</button></div>
      {setup.error ? <p className="field-error" role="alert">{errorText(setup.error)}</p> : null}
    </form>
  );
}

function UnlockForm() {
  const refresh = useRefresh();
  const [mode, setMode] = useState<'passphrase' | 'recovery'>('passphrase');
  const [value, setValue] = useState('');
  const unlock = useMutation({ mutationKey: ['sync-key'], mutationFn: () => api.syncUnlock(mode === 'passphrase' ? { passphrase: value } : { recoveryCode: value }), onSuccess: (next) => { setValue(''); refresh(next); } });
  return (
    <form className="sync-stack" onSubmit={(event) => { event.preventDefault(); if (value) unlock.mutate(); }} data-testid="sync-unlock">
      <p>这个仓库里已有墨构数据。输入同步口令或恢复码，验证通过后下载所有书和分析；本机已有的同一本书会自动合并。</p>
      <label className="form-field">
        <span>{mode === 'passphrase' ? '同步口令' : '恢复码'}</span>
        <input className={mode === 'recovery' ? 'input mono' : 'input'} type={mode === 'passphrase' ? 'password' : 'text'} autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} placeholder={mode === 'recovery' ? 'XXXX-XXXX-…' : ''} data-testid="sync-unlock-input" />
      </label>
      <div className="settings-row">
        <button type="submit" className="btn btn-primary" disabled={unlock.isPending || !value} data-testid="sync-unlock-submit">{unlock.isPending ? '正在验证…' : '验证并开始同步'}</button>
        <button type="button" className="btn-text" onClick={() => { setMode(mode === 'passphrase' ? 'recovery' : 'passphrase'); setValue(''); }}>{mode === 'passphrase' ? '改用恢复码' : '改用同步口令'}</button>
      </div>
      {unlock.error ? <p className="field-error" role="alert">{errorText(unlock.error)}</p> : null}
    </form>
  );
}

function RecoveryReveal({ code, onDone }: { code: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <section className="panel settings-section" aria-label="恢复码" data-testid="sync-recovery">
      <h2>保存恢复码</h2>
      <p>忘记同步口令时，用恢复码在新设备上解锁。它只显示这一次，请抄下来或存进密码管理器。</p>
      <p className="sync-code mono" data-testid="sync-recovery-code">{code}</p>
      <div className="settings-row"><button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(code)}>复制恢复码</button></div>
      <label className="switch"><input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} data-testid="sync-recovery-saved" />我已保存恢复码</label>
      <div className="settings-row"><button type="button" className="btn btn-primary" disabled={!saved} onClick={onDone} data-testid="sync-recovery-done">完成</button></div>
    </section>
  );
}
/* ---------- 管理 ---------- */

function ManageView({ status, onRecovery }: { status: SyncStatus; onRecovery: (code: string) => void }) {
  return (
    <div className="sync-stack" data-testid="sync-manage">
      <StatusPanel status={status} />
      <div className="settings-columns">
        <div className="settings-stack">
          <SettingsPanel status={status} />
          <SecurityPanel status={status} onRecovery={onRecovery} />
        </div>
        <div className="settings-stack">
          <CloudBooks />
          <Devices />
          <SyncLog />
        </div>
      </div>
    </div>
  );
}

function StatusPanel({ status }: { status: SyncStatus }) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const now = useMutation({
    mutationFn: api.syncNow,
    onSettled: () => {
      refresh();
      for (const key of ['sync-log', 'sync-books', 'sync-devices', 'books']) void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const issue = status.issue;
  return (
    <section className="panel settings-section" aria-label="同步状态" data-testid="sync-status-panel">
      <h2>多设备同步</h2>
      <div className="settings-row">
        <span className="badge" data-testid="sync-state" data-state={status.state ?? ''}>{syncLabel(status)}</span>
        <span className="meta">{status.account?.login} · <span className="mono">{status.repo?.fullName}</span> · 这台设备：{status.device.name}</span>
      </div>
      <div className="settings-row">
        <button type="button" className="btn btn-primary" disabled={now.isPending || status.state === 'syncing'} onClick={() => now.mutate()} data-testid="sync-now">{now.isPending || status.state === 'syncing' ? '正在同步…' : '立即同步'}</button>
        {status.nextSyncAt ? <span className="meta">下次自动同步 {new Date(status.nextSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span> : !status.settings.auto ? <span className="meta">自动同步已暂停</span> : null}
      </div>
      {now.data && !now.isPending ? <p className="meta" role="status" data-testid="sync-result">{now.data.ok ? `同步完成 · 上传 ${now.data.pushed} 处 · 下载 ${now.data.pulled} 处${now.data.conflicts ? ` · 合并冲突 ${now.data.conflicts} 处` : ''}` : now.data.message}</p> : null}
      {now.error ? <p className="field-error" role="alert">{errorText(now.error)}</p> : null}
      {issue ? (
        <div className="sync-issue" role="alert" data-testid="sync-issue">
          <p>{issue.message}</p>
          {status.state === 'needs_auth' ? <ConnectStep status={status} /> : null}
          {status.state === 'needs_passphrase' ? <UnlockForm /> : null}
        </div>
      ) : null}
      {status.scopeIssues.length > 0 ? <ul className="check-list" data-tone="exclude">{status.scopeIssues.map((item) => <li key={`${item.code}:${item.scope ?? ''}`}>{item.message}</li>)}</ul> : null}
    </section>
  );
}

function SettingsPanel({ status }: { status: SyncStatus }) {
  const refresh = useRefresh();
  const save = useMutation({ mutationFn: api.syncSettings, onSuccess: refresh });
  const [name, setName] = useState(status.settings.deviceName);
  const [proxyUrl, setProxyUrl] = useState(status.settings.proxy.mode === 'custom' ? status.settings.proxy.url : 'http://127.0.0.1:7890');
  const proxy = status.settings.proxy;
  const setProxy = (next: SyncProxy): void => save.mutate({ proxy: next });
  return (
    <section className="panel settings-section" aria-label="同步设置">
      <h2>设置</h2>
      <label className="switch"><input type="checkbox" checked={status.settings.auto} onChange={(event) => save.mutate({ auto: event.target.checked })} data-testid="sync-auto" />自动同步（启动后、每 10 分钟、本机改动后）</label>
      <label className="switch"><input type="checkbox" checked={status.settings.uploadSource} onChange={(event) => save.mutate({ uploadSource: event.target.checked })} />上传原文（加密）。关闭后只同步分析，其他设备需要自己导入同一个 TXT</label>
      <label className="form-field">
        <span>设备名</span>
        <div className="settings-row">
          <input className="input" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          <button type="button" className="btn btn-sm" disabled={!name.trim() || name === status.settings.deviceName} onClick={() => save.mutate({ deviceName: name.trim() })}>保存</button>
        </div>
      </label>
      <label className="form-field">
        <span>网络代理</span>
        <div className="settings-row">
          <select className="select" value={proxy.mode} onChange={(event) => setProxy(event.target.value === 'custom' ? { mode: 'custom', url: proxyUrl } : { mode: event.target.value as 'system' | 'none' })}>
            <option value="system">跟随系统（HTTPS_PROXY 环境变量）</option>
            <option value="none">不使用</option>
            <option value="custom">自定义</option>
          </select>
          {proxy.mode === 'custom' ? <><input className="input mono" value={proxyUrl} onChange={(event) => setProxyUrl(event.target.value)} /><button type="button" className="btn btn-sm" disabled={proxyUrl === proxy.url} onClick={() => setProxy({ mode: 'custom', url: proxyUrl })}>保存</button></> : null}
        </div>
      </label>
      {save.error ? <p className="field-error" role="alert">{errorText(save.error)}</p> : null}
    </section>
  );
}

const BOOK_STATE: Record<SyncBook['state'], string> = {
  synced: '已同步', remote_only: '只在云端', excluded: '这台电脑不同步', missing_source: '缺原文', conflict: '需要选择', local_only: '等待上传', deleted: '已从所有设备删除',
};

function CloudBooks() {
  const queryClient = useQueryClient();
  const books = useQuery({ queryKey: ['sync-books'], queryFn: api.syncBooks, retry: false });
  const [removing, setRemoving] = useState<SyncBook | null>(null);
  const after = (): void => { for (const key of ['sync-books', 'sync-status', 'sync-log', 'books']) void queryClient.invalidateQueries({ queryKey: [key] }); };
  const act = useMutation({ mutationFn: (task: () => Promise<unknown>) => task(), onSettled: after });
  return (
    <section className="panel settings-section" aria-label="云端的书" data-testid="sync-books">
      <h2>云端的书</h2>
      {books.isLoading ? <><div className="skeleton" style={{ width: '70%' }} /><div className="skeleton" style={{ width: '50%' }} /></> : null}
      {books.error ? <p className="field-error" role="alert">{errorText(books.error)} <button type="button" className="btn-text" onClick={() => void books.refetch()}>重试</button></p> : null}
      {books.data && books.data.length === 0 ? <p className="meta">还没有书。导入的书会在下次同步时上传。</p> : null}
      {books.data && books.data.length > 0 ? (
        <ul className="backup-list">
          {books.data.map((book) => (
            <li key={book.key ?? book.localBookId ?? book.title} className="backup-row" data-state={book.state}>
              <span className="backup-row-name">{book.title}</span>
              <span className="meta">{book.chars.toLocaleString('zh-CN')} 字 · {BOOK_STATE[book.state]}</span>
              {book.key && (book.state === 'remote_only' || book.state === 'excluded') && !book.localBookId ? <button type="button" className="btn btn-sm" disabled={act.isPending} onClick={() => act.mutate(() => api.syncDownloadBook(book.key!))}>下载到本机</button> : null}
              {book.key && book.state === 'conflict' ? (
                <>
                  <button type="button" className="btn btn-sm" disabled={act.isPending} onClick={() => act.mutate(() => api.syncResolveBook(book.key!, 'local'))}>以本机为准</button>
                  <button type="button" className="btn btn-sm" disabled={act.isPending || !book.hasSource} onClick={() => act.mutate(() => api.syncResolveBook(book.key!, 'remote'))}>以云端为准</button>
                </>
              ) : null}
              {book.key && book.state !== 'deleted' && book.state !== 'local_only' ? <button type="button" className="btn-text" disabled={act.isPending} onClick={() => setRemoving(book)}>从云端删除</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {act.error ? <p className="field-error" role="alert">{errorText(act.error)}</p> : null}
      {removing ? <ConfirmDialog title="从云端删除" message={`《${removing.title}》会从云端删除，其他设备下次同步时删除它（删除前自动备份）。${removing.localBookId ? '这台电脑上的这本书保留，但不再同步。' : ''}`} confirmLabel="从云端删除" danger busy={act.isPending} onCancel={() => setRemoving(null)} onConfirm={() => { const key = removing.key!; setRemoving(null); act.mutate(() => api.syncDeleteRemoteBook(key)); }} /> : null}
    </section>
  );
}

function Devices() {
  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: ['sync-devices'], queryFn: api.syncDevices, retry: false });
  const remove = useMutation({ mutationFn: api.syncRemoveDevice, onSettled: () => void queryClient.invalidateQueries({ queryKey: ['sync-devices'] }) });
  return (
    <section className="panel settings-section" aria-label="设备">
      <h2>设备</h2>
      {devices.isLoading ? <div className="skeleton" style={{ width: '60%' }} /> : null}
      {devices.error ? <p className="field-error" role="alert">{errorText(devices.error)}</p> : null}
      <ul className="backup-list" data-testid="sync-devices">
        {(devices.data ?? []).map((device) => (
          <li key={device.id} className="backup-row">
            <span className="backup-row-name">{device.name}{device.current ? '（这台）' : ''}</span>
            <span className="meta">{device.os} · v{device.appVersion}{device.lastSyncAt ? ` · ${relativeTime(device.lastSyncAt)}` : ''}</span>
            {!device.current ? <button type="button" className="btn-text" disabled={remove.isPending} onClick={() => remove.mutate(device.id)}>移除记录</button> : null}
          </li>
        ))}
      </ul>
      <p className="meta">移除记录不会撤销那台设备的访问。设备丢失时，用「更改同步口令」并勾选「让其他设备重新验证」。</p>
    </section>
  );
}

function SyncLog() {
  const log = useQuery({ queryKey: ['sync-log'], queryFn: api.syncLog });
  return (
    <section className="panel settings-section" aria-label="同步记录">
      <h2>同步记录</h2>
      {log.isLoading ? <div className="skeleton" style={{ width: '60%' }} /> : null}
      {log.data && log.data.length === 0 ? <p className="meta">还没有同步过。</p> : null}
      <ul className="backup-list" data-testid="sync-log">
        {(log.data ?? []).slice(0, 50).map((entry) => (
          <li key={entry.id} className="backup-row" data-ok={entry.ok}>
            <span className="backup-row-name">{entry.ok ? '✓' : '✕'} {relativeTime(entry.at)}</span>
            <span className="meta">{entry.ok ? `上传 ${entry.pushed} · 下载 ${entry.pulled}${entry.conflicts ? ` · 冲突合并 ${entry.conflicts}` : ''}${entry.message ? ` · ${entry.message}` : ''}` : entry.message} · {entry.ms} ms</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
function SecurityPanel({ status, onRecovery }: { status: SyncStatus; onRecovery: (code: string) => void }) {
  const refresh = useRefresh();
  const [passphrase, setPassphrase] = useState('');
  const [rotate, setRotate] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'disconnect' | 'recovery' | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetName, setResetName] = useState('');
  const [resetPass, setResetPass] = useState('');
  const change = useMutation({
    mutationFn: () => api.syncChangePassphrase(passphrase, rotate),
    onSuccess: (result) => { setPassphrase(''); setDone(rotate ? '已更换数据密钥，其他设备下次同步时需要输入新口令' : '同步口令已更改'); if (result.recoveryCode) onRecovery(result.recoveryCode); refresh(); },
  });
  const regenerate = useMutation({ mutationFn: api.syncRegenerateRecovery, onSuccess: (result) => { setConfirm(null); onRecovery(result.recoveryCode); } });
  const disconnect = useMutation({ mutationFn: api.syncDisconnect, onSuccess: (next) => { setConfirm(null); refresh(next); } });
  const reset = useMutation({ mutationFn: () => api.syncResetRemote(resetName, resetPass), onSuccess: (result) => { setResetOpen(false); setResetName(''); setResetPass(''); onRecovery(result.recoveryCode); refresh(); } });
  const error = change.error ?? regenerate.error ?? disconnect.error ?? reset.error;
  return (
    <section className="panel settings-section" aria-label="口令与安全">
      <h2>口令与安全</h2>
      <form className="sync-stack" onSubmit={(event) => { event.preventDefault(); if (passphrase.length >= SYNC_PASSPHRASE_MIN) change.mutate(); }}>
        <label className="form-field"><span>新的同步口令（至少 {SYNC_PASSPHRASE_MIN} 位）</span><input className="input" type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} data-testid="sync-new-pass" /></label>
        <label className="switch"><input type="checkbox" checked={rotate} onChange={(event) => setRotate(event.target.checked)} />同时让其他设备重新验证（换新数据密钥、重新加密云端文件，设备丢失时用）</label>
        <div className="settings-row"><button type="submit" className="btn" disabled={change.isPending || passphrase.length < SYNC_PASSPHRASE_MIN || status.state === 'syncing'}>{change.isPending ? '正在更改…' : '更改同步口令'}</button></div>
        {done ? <p className="meta" role="status">{done}</p> : null}
      </form>
      <div className="settings-row">
        <button type="button" className="btn" onClick={() => setConfirm('recovery')}>重新生成恢复码</button>
        <button type="button" className="btn" onClick={() => setConfirm('disconnect')} data-testid="sync-disconnect">断开同步</button>
        <button type="button" className="btn-text" onClick={() => setResetOpen(!resetOpen)}>重置云端数据…</button>
      </div>
      {resetOpen ? (
        <form className="sync-stack sync-danger" onSubmit={(event) => { event.preventDefault(); reset.mutate(); }}>
          <p>忘记口令且丢了恢复码时的最后手段：清空云端，用这台电脑的数据和新口令重新开始。其他设备需要重新输入新口令，它们只在本机的改动会在重新加入时合并上来。</p>
          <label className="form-field"><span>输入仓库全名 <span className="mono">{status.repo?.fullName}</span> 确认</span><input className="input mono" value={resetName} onChange={(event) => setResetName(event.target.value)} /></label>
          <label className="form-field"><span>新的同步口令</span><input className="input" type="password" autoComplete="new-password" value={resetPass} onChange={(event) => setResetPass(event.target.value)} /></label>
          <div className="settings-row"><button type="submit" className="btn btn-danger" disabled={reset.isPending || resetName !== status.repo?.fullName || resetPass.length < SYNC_PASSPHRASE_MIN}>{reset.isPending ? '正在重置…' : '清空云端并重新开始'}</button></div>
        </form>
      ) : null}
      {error ? <p className="field-error" role="alert">{errorText(error)}</p> : null}
      {confirm === 'recovery' ? <ConfirmDialog title="重新生成恢复码" message="旧恢复码会立即失效。新的恢复码只显示一次。" confirmLabel="生成新恢复码" busy={regenerate.isPending} onCancel={() => setConfirm(null)} onConfirm={() => regenerate.mutate()} /> : null}
      {confirm === 'disconnect' ? <ConfirmDialog title="断开同步" message="这台电脑上的数据全部保留，只是不再同步；保存的 GitHub 授权和同步密钥会删除。云端数据不受影响，以后可以重新加入。" confirmLabel="断开同步" danger busy={disconnect.isPending} onCancel={() => setConfirm(null)} onConfirm={() => disconnect.mutate()} /> : null}
    </section>
  );
}
