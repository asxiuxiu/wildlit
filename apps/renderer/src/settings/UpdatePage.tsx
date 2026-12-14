import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspaceStatus } from './WorkspacePages';

const releases = 'https://github.com/asxiuxiu/inkframe/releases';

export function useUpdateStatus() {
  return useQuery({
    queryKey: ['desktop-update'],
    queryFn: () => window.inkframe?.updates?.() ?? null,
    refetchInterval: query => {
      const state = query.state.data;
      if (!state) return false;
      return ['checking', 'downloading', 'installing'].includes(state.phase) ? 600 : 12000;
    },
  });
}

export function UpdatePage({ onBackup }: { onBackup: () => void }) {
  const current = useWorkspaceStatus().data?.version;
  const [failedUrl, setFailedUrl] = useState('');
  const check = useMutation({
    mutationFn: async () => {
      if (!window.inkframe?.checkUpdate) throw new Error();
      return window.inkframe.checkUpdate();
    },
  });
  const client = useQueryClient();
  const status = useUpdateStatus();
  const state = status.data;
  const action = useMutation({
    mutationFn: (command: 'manual' | 'notify' | 'auto' | 'check' | 'download' | 'install') => window.inkframe!.updates!(command),
    onSuccess: value => client.setQueryData(['desktop-update'], value),
    onSettled: () => client.invalidateQueries({ queryKey: ['backups'] }),
  });
  function run(command: Parameters<typeof action.mutate>[0]) {
    action.mutate(command);
    void status.refetch();
  }
  const busy = action.isPending || !!state && ['downloading', 'checking', 'installing'].includes(state.phase);
  const latest = check.data;
  const newer = latest && current && latest.version.localeCompare(current, 'en', { numeric: true }) > 0;

  async function open(url: string) {
    setFailedUrl('');
    const opened = await window.inkframe?.openExternal?.(url).catch(() => false);
    if (!opened) setFailedUrl(url);
  }

  return (
    <section className="panel settings-section update-section">
      <h2>墨构 INKFRAME · {current ? `v${current}` : '版本未知'}</h2>
      {state ? <>
        <label className="form-field"><span>Windows 正式版更新</span>
          <select className="select" value={state.mode} disabled={busy} onChange={e => run(e.target.value as typeof state.mode)}>
            <option value="manual">仅手动检查</option>
            <option value="notify">自动检查，发现新版时提醒</option>
            <option value="auto">自动检查并在后台下载</option>
          </select>
        </label>
        <p>自动模式会在启用时、启动后及每 6 小时连接 GitHub。下载完成后由你决定安装时间，退出时不会自动安装。</p>
        <div role="status">
          {state.phase === 'idle' && '尚未检查更新。'}
          {state.phase === 'checking' && '正在检查稳定版…'}
          {state.phase === 'available' && `发现新版本 v${state.version}`}
          {state.phase === 'latest' && '当前已是最新稳定版。'}
          {state.phase === 'downloading' && `正在下载并校验 v${state.version} · ${state.percent ?? 0}%`}
          {state.phase === 'ready' && `v${state.version} 已通过校验，可以安装。`}
          {state.phase === 'installing' && '正在备份工作区并复核安装包…'}
          {state.phase === 'error' && state.message}
          {action.isError && '无法联系更新服务，请稍后重试。'}
        </div>
        <div className="settings-row">
          {state.phase === 'available' ? <button className="btn btn-primary" disabled={busy} onClick={() => run('download')}>下载更新</button>
            : state.phase === 'ready' ? <button className="btn btn-primary" disabled={busy} onClick={() => run('install')}>备份并安装更新</button>
            : <button className="btn btn-primary" disabled={busy} onClick={() => run('check')}>检查更新</button>}
          <button className="btn" onClick={() => open(releases)}>发布说明与校验文件</button>
        </div>
      </> : <>
      <p>点击检查时才会连接 GitHub 查询公开版本。不会自动安装或重启。</p>
      <div className="settings-row">
        <button className="btn btn-primary" type="button" disabled={check.isPending} onClick={() => { setFailedUrl(''); check.mutate(); }}>
          {check.isPending ? '正在检查…' : '检查更新'}
        </button>
        <button className="btn" type="button" onClick={() => open(releases)}>发布说明与校验文件</button>
      </div>
      <div role="status">
        {check.isError ? '暂时无法连接 GitHub，请稍后重试或手动查看发布页。' : null}
        {check.isSuccess && !latest ? '暂未找到可下载的当前系统稳定版。' : null}
        {latest && !newer ? current ? '当前版本已是最新或高于公开版本。' : `最新稳定版 v${latest.version}` : null}
        {newer && <div className="settings-row">发现新版本 v{latest.version}
          <button className="btn btn-primary" type="button" onClick={() => open(latest.url)}>下载当前系统安装包</button>
        </div>}
      </div>
      </>}
      {failedUrl && <p role="alert">无法打开浏览器，请复制网址访问 {failedUrl}</p>}
      <h2>如何更新桌面版</h2>
      <p>先保存草稿并等待分析结束，<button type="button" className="btn-text" onClick={onBackup}>备份工作区</button>。Windows 运行新版安装程序并选择原安装目录；macOS 打开 DMG 后将墨构替换到「应用程序」。请核对发布页的 SHA-256 和安装包数字签名。</p>
    </section>
  );
}
