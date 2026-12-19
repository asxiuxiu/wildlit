import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, size } from './helpers';

test('关于与更新：手动查询、拒绝不匹配的安装包、离线后重试', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-update-')), { INKFRAME_APP_VERSION: '1.9.0' });
  try {
    const win = await app.firstWindow();
    await size(app, 1024, 640);
    await expect(win.getByLabel('写下想法')).toBeVisible();
    const brand = win.getByRole('button', { name: '返回首页', exact: true });
    await expect(brand).toHaveText('象外 WILDLIT');
    await expect(brand.locator('img')).toBeVisible();
    await expect.poll(() => brand.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await brand.click();
    await win.getByRole('button', { name: '书库', exact: true }).click();
    await expect(win.getByTestId('home')).toHaveCount(0);
    await expect(win.getByTestId('import-book')).toBeVisible();
    await app.evaluate(({ net, ipcMain }) => {
      ipcMain.removeHandler('inkframe:open-external');
      ipcMain.handle('inkframe:open-external', () => false);
      let calls = 0;
      net.fetch = async input => {
        if (input !== 'https://api.github.com/repos/asxiuxiu/wildlit/releases/latest') throw new Error('Unexpected release URL');
        calls++;
        if (calls === 1) throw new Error('offline');
        const name = process.platform === 'darwin'
          ? `InkFrame-1.10.0-mac-${process.arch}.dmg`
          : 'InkFrame-1.10.0-windows-x64.exe';
        const url = `https://github.com/asxiuxiu/wildlit/releases/download/v1.10.0/${name}`;
        return Response.json({ tag_name: 'v1.10.0', assets: [{ name, browser_download_url: calls === 2 ? url + '.other' : url }] });
      };
    });
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByRole('tab', { name: '关于与更新' }).click();
    await win.getByRole('button', { name: '发布说明与校验文件' }).click();
    await expect(win.getByRole('alert')).toContainText('https://github.com/asxiuxiu/wildlit/releases');
    const check = win.getByRole('button', { name: '检查更新' });
    await check.click();
    await expect(win.getByText(/暂时无法连接 GitHub/)).toBeVisible();
    await check.click();
    await expect(win.getByText(/暂未找到可下载/)).toBeVisible();
    await check.click();
    await expect(win.getByText(/发现新版本 v1.10.0/)).toBeVisible();
    await expect(win.getByRole('button', { name: '下载当前系统安装包' })).toBeVisible();
    await win.getByRole('button', { name: '备份工作区' }).click();
    await expect(win.getByTestId('settings-page-backup')).toHaveAttribute('aria-selected', 'true');
  } finally {
    await app.close();
  }
});

test('正式版更新面板显示后台下载、待安装提示和备份失败，失败后可重试', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-signed-ui-')));
  try {
    const win = await app.firstWindow();
    await expect(win.getByLabel('写下想法')).toBeVisible();
    // 用主进程 IPC 模拟签名包状态，不下载、不安装。
    await app.evaluate(({ ipcMain }) => {
      let state = { mode: 'manual', phase: 'idle', version: '2.0.0', message: '' };
      ipcMain.removeHandler('inkframe:updates');
      ipcMain.handle('inkframe:updates', async (_, action) => {
        if (action === 'auto') {
          state = { ...state, mode: 'auto', phase: 'downloading' };
          await new Promise(resolve => setTimeout(resolve, 500));
          state.phase = 'ready';
        }
        if (action === 'install') state = { ...state, phase: 'error', message: '工作区备份失败，已停止安装。' };
        if (action === 'check') state = { ...state, phase: 'latest', message: '' };
        return state;
      });
    });
    await win.reload();
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByRole('tab', { name: '关于与更新' }).click();
    await win.getByLabel('Windows 正式版更新').selectOption('auto');
    await expect(win.getByRole('button', { name: '更新已就绪' })).toBeVisible();
    await win.getByRole('button', { name: '新对话', exact: true }).click();
    await win.getByRole('button', { name: '更新已就绪' }).click();
    await win.getByRole('button', { name: '备份并安装更新' }).click();
    await expect(win.getByText(/工作区备份失败/)).toBeVisible();
    await win.getByRole('button', { name: '检查更新' }).click();
    await expect(win.getByText('当前已是最新稳定版。')).toBeVisible();
  } finally { await app.close(); }
});
