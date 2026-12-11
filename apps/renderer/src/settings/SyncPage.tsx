import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SYNC_PASSPHRASE_MIN, type SyncBook, type SyncProxy, type SyncStatus } from '@inkframe/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { api, ApiError, openExternal } from '../lib/api';
import { relativeTime } from '../lib/format';

/**
 * 同步（docs/design/SYNC.md 第二节）：没开启时是三步向导（连接 GitHub → 选择仓库 → 同步口令），
 * 开启后是管理页：状态、设置、云端的书、设备、记录、口令与恢复码、断开与重置。
 */

const errorText = (error: unknown): string => (error instanceof ApiError ? error.message : '操作失败，请重试');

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
  const stepIndex = status.phase === 'off' || status.phase === 'authorizing' ? 1 : status.phase === 'choose_repo' ? 2 : 3;
  return (
    <section className="panel settings-section" aria-label="开启同步" data-testid="sync-wizard">
      <h2>多设备同步</h2>
      <p>把书、分析、讨论、练习和方法同步到你自己的 GitHub 私有仓库。每个文件都先在本机加密，GitHub 和墨构都看不到内容。模型来源与 API Key 不同步。</p>
      <ol className="sync-steps" aria-label="步骤">
        {['连接 GitHub', '选择仓库', '同步口令'].map((label, index) => <li key={label} data-current={index + 1 === stepIndex} data-done={index + 1 < stepIndex}>{index + 1}. {label}</li>)}
      </ol>
      {stepIndex === 1 ? <ConnectStep status={status} /> : null}
      {stepIndex === 2 ? <RepoStep status={status} /> : null}
      {stepIndex === 3 ? <KeyStep status={status} onRecovery={onRecovery} /> : null}
    </section>
  );
}

function ConnectStep({ status }: { status: SyncStatus }) {
  const refresh = useRefresh();
  const [advanced, setAdvanced] = useState(!status.methods.device);
  const start = useMutation({ mutationFn: api.syncStartDeviceAuth, onSuccess: refresh });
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
      {status.methods.device ? (
        <div className="settings-row">
          <button type="button" className="btn btn-primary" disabled={start.isPending} onClick={() => start.mutate()} data-testid="sync-connect">{start.isPending ? '正在连接…' : '连接 GitHub'}</button>
          <button type="button" className="btn-text" onClick={() => setAdvanced(!advanced)}>{advanced ? '收起高级选项' : '高级：使用个人访问令牌'}</button>
        </div>
      ) : <p className="meta">这个版本没有配置 GitHub App，请使用细粒度个人访问令牌。</p>}
      {start.error ? <p className="field-error" role="alert">{errorText(start.error)}</p> : null}
      {advanced ? <TokenForm /> : null}
    </div>
  );
}

function TokenForm() {
  const refresh = useRefresh();
  const [token, setToken] = useState('');
  const submit = useMutation({ mutationFn: () => api.syncUseToken(token), onSuccess: (next) => { setToken(''); refresh(next); } });
  return (
    <form className="sync-stack" onSubmit={(event) => { event.preventDefault(); if (token.trim().length >= 20) submit.mutate(); }}>
      <p className="meta">
        在 GitHub 上新建一个细粒度个人访问令牌：只选同步用的那个仓库，权限给 Contents 读写。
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
function RepoStep({ status }: { status: SyncStatus }) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const repos = useQuery({ queryKey: ['sync-repos'], queryFn: api.syncRepos, retry: false });
  const [name, setName] = useState<string | null>(null);
  const done = (result: { hasData: boolean }): void => {
    queryClient.setQueryData(['sync-has-data'], result.hasData);
    refresh();
  };
  const select = useMutation({ mutationFn: api.syncSelectRepo, onSuccess: done });
  const create = useMutation({ mutationFn: api.syncCreateRepo, onSuccess: done });
  const newName = name ?? repos.data?.suggestedName ?? 'inkframe-sync';
  const error = select.error ?? create.error;
  return (
    <div className="sync-stack" data-testid="sync-repos">
      <p>同步数据放在一个私有仓库里。推荐新建一个专用仓库；公开仓库不能选。</p>
      <div className="settings-row">
        <input className="input mono" value={newName} onChange={(event) => setName(event.target.value)} aria-label="新仓库名" data-testid="sync-new-repo-name" />
        <button type="button" className="btn btn-primary" disabled={create.isPending || !/^[A-Za-z0-9._-]{1,100}$/.test(newName)} onClick={() => create.mutate(newName)} data-testid="sync-create-repo">{create.isPending ? '正在新建…' : '新建私有仓库'}</button>
      </div>
      <h3>或选择已有仓库</h3>
      {repos.isLoading ? <><div className="skeleton" style={{ width: '70%' }} /><div className="skeleton" style={{ width: '50%' }} /></> : null}
      {repos.error ? <p className="field-error" role="alert">读取仓库列表失败：{errorText(repos.error)} <button type="button" className="btn-text" onClick={() => void repos.refetch()}>重试</button></p> : null}
      {repos.data && repos.data.repos.length === 0 ? <p className="meta">还没有能访问的仓库。</p> : null}
      {repos.data && repos.data.repos.length > 0 ? (
        <ul className="backup-list">
          {repos.data.repos.map((repo) => (
            <li key={repo.fullName} className="backup-row">
              <span className="backup-row-name mono">{repo.fullName}</span>
              {!repo.private ? <span className="meta">公开仓库不能用</span> : !repo.writable ? <span className="meta">没有写入权限</span> : null}
              <button type="button" className="btn btn-sm" disabled={!repo.private || !repo.writable || select.isPending} onClick={() => select.mutate(repo.fullName)} data-testid={`sync-pick-${repo.fullName}`}>选择</button>
            </li>
          ))}
        </ul>
      ) : null}
      {status.installUrl ? <p className="meta">看不到想要的仓库？<button type="button" className="btn-text" onClick={() => void openExternal(status.installUrl!)}>授权墨构访问更多仓库</button></p> : null}
      {error ? <p className="field-error" role="alert">{errorText(error)}</p> : null}
    </div>
  );
}

function KeyStep({ status, onRecovery }: { status: SyncStatus; onRecovery: (code: string) => void }) {
  const queryClient = useQueryClient();
  const known = queryClient.getQueryData<boolean>(['sync-has-data']);
  // 页面重开后不知道仓库里有没有数据：再选一次同一个仓库来确认（不改任何东西）
  const probe = useQuery({ queryKey: ['sync-has-data'], queryFn: async () => (await api.syncSelectRepo(status.repo!.fullName)).hasData, enabled: known === undefined && Boolean(status.repo), retry: false, staleTime: Infinity });
  const hasData = known ?? probe.data;
  return (
    <div className="sync-stack">
      <p className="meta">仓库：<span className="mono">{status.repo?.fullName}</span></p>
      {hasData === undefined ? (probe.error ? <p className="field-error" role="alert">{errorText(probe.error)}</p> : <div className="skeleton" style={{ width: '50%' }} />) : null}
      {hasData === false ? <SetupForm onRecovery={onRecovery} /> : null}
      {hasData === true ? <UnlockForm /> : null}
    </div>
  );
}

function SetupForm({ onRecovery }: { onRecovery: (code: string) => void }) {
  const refresh = useRefresh();
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const setup = useMutation({ mutationFn: () => api.syncSetup(first), onSuccess: (result) => { onRecovery(result.recoveryCode); refresh(); } });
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
  const unlock = useMutation({ mutationFn: () => api.syncUnlock(mode === 'passphrase' ? { passphrase: value } : { recoveryCode: value }), onSuccess: (next) => { setValue(''); refresh(next); } });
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
