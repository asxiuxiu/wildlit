import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, dialog, ipcMain } from 'electron';
import { createUpdateFlow, isMode } from './updateFlow';

// 校验时不拼接脚本参数。系统工具不可用、签名无效或完整证书主体不符都拒绝安装。
async function verifySignature(file: string, publisher: string) {
  const powershell = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference = 'Stop'; $s = Get-AuthenticodeSignature -LiteralPath $env:INK_INSTALLER; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -cne $env:INK_SUBJECT) { exit 1 }"],
  { windowsHide: true, timeout: 30000, env: { ...process.env, INK_INSTALLER: file, INK_SUBJECT: publisher } });
}

function setup(backup: () => Promise<void>) {
  if (!app.isPackaged || process.platform !== 'win32') return null;
  const publisher = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')).inkframePublisher;
  if (!publisher || !existsSync(join(process.resourcesPath, 'app-update.yml'))) return null;
  const { NsisUpdater } = createRequire(join(process.resourcesPath, 'updater/index.js'))('electron-updater') as typeof import('electron-updater');
  const updater = new NsisUpdater({ provider: 'github', owner: 'asxiuxiu', repo: 'inkframe' });
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.disableWebInstaller = true;
  updater.verifyUpdateCodeSignature = async (_, file) => {
    try { await verifySignature(file, publisher); return null; }
    catch { return '发布者签名校验失败'; }
  };
  const pref = join(app.getPath('userData'), 'update-mode');
  let value: string | undefined;
  try { value = readFileSync(pref, 'utf8'); } catch { /* 初次运行只允许手动检查 */ }
  let sha512: string;
  const flow = createUpdateFlow(isMode(value) ? value : 'manual', {
    persist: mode => writeFileSync(pref, mode),
    check: async () => {
      const result = await updater.checkForUpdates();
      if (!result) throw new Error('更新通道不可用');
      if (!result.isUpdateAvailable) return null;
      const { version, files } = result.updateInfo;
      if (!/^\d+\.\d+\.\d+$/.test(version) || files.length !== 1 ||
        files[0]?.url !== `InkFrame-${version}-windows-x64.exe` || !files[0].sha512) throw new Error('更新清单不符');
      sha512 = files[0].sha512;
      return version;
    },
    download: () => updater.downloadUpdate(),
    verify: async file => {
      const hash = createHash('sha512');
      for await (const part of createReadStream(file)) hash.update(part);
      if (hash.digest('base64') !== sha512) throw new Error('安装包校验失败');
      await verifySignature(file, publisher);
    },
    confirm: async () => (await dialog.showMessageBox({
      type: 'question', message: '备份工作区并退出墨构安装更新？',
      detail: '请先保存所有草稿并等待分析、同步任务结束。本机暂存内容不在工作区备份内。',
      buttons: ['稍后再说', '备份并安装'], defaultId: 0, cancelId: 0,
    })).response === 1,
    backup,
    install: () => updater.quitAndInstall(false, true),
  });
  updater.on('error', () => {
    if (flow.state.phase === 'installing') flow.fail('安装未能启动，请手动查看发布页。');
  });
  updater.on('download-progress', ({ percent }) => { flow.state.percent = Math.round(percent); });
  const check = () => {
    if (flow.state.mode !== 'manual' && flow.state.phase !== 'ready') void flow.run('check');
  };
  setTimeout(check, 30000).unref();
  setInterval(check, 6 * 60 * 60 * 1000).unref();
  return flow;
}

export function registerUpdates(backup: () => Promise<void>) {
  let flow: ReturnType<typeof setup> = null;
  try { flow = setup(backup); } catch { console.warn('自动更新不可用，保留手动下载。'); }
  ipcMain.handle('inkframe:updates', async (_, action: unknown) => {
    if (action !== undefined) await flow?.run(action);
    return flow?.state ?? null;
  });
}
