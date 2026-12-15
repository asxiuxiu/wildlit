import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeGitHub } from '../packages/server/test/fakeGitHub';
import { api, launch, open, shots } from './helpers';

const TOKEN = 'ghp_e2e_token_00000000000000000000000';

test('同步设置：个人访问令牌 → 新建私有仓库 → 设置口令 → 保存恢复码 → 已同步，状态栏可进入同步页', async () => {
  test.setTimeout(120_000);
  mkdirSync(shots, { recursive: true });
  const gh = new FakeGitHub();
  const base = await gh.start();
  gh.addUser(TOKEN, 'alice');
  gh.repos.set('alice/public', { fullName: 'alice/public', private: false, branch: 'main', ref: null });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-sync-'));
  const app = await launch(dataDir, { INKFRAME_GITHUB_API: base, INKFRAME_GITHUB_WEB: base, INKFRAME_GITHUB_CLIENT_ID: '' });
  try {
    const win = await open(app);
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByTestId('settings-page-sync').click();
    await expect(win.getByTestId('sync-wizard')).toBeVisible();
    await expect(win.getByTestId('sync-wizard')).toContainText('没有配置 GitHub App');

    await win.getByTestId('sync-token').fill(TOKEN);
    await win.getByTestId('sync-token-submit').click();
    await expect(win.getByTestId('sync-repos')).toBeVisible();
    await expect(win.getByText('alice/public')).toHaveCount(0);
    await expect(win.getByText(/公开或只读仓库已隐藏/)).toBeVisible();
    await win.getByTestId('sync-use-repo').click();
    await expect(win.getByRole('alert')).toContainText('请核对仓库名');
    await expect(win.getByRole('alert')).not.toContainText('SYNC_REPO_ACCESS');
    await win.screenshot({ path: join(shots, 'sync-repo.png') });
    await win.getByRole('button', { name: '新建私有仓库' }).click();
    await expect(win.getByTestId('sync-new-repo-name')).toHaveValue('inkframe-sync');
    await win.getByTestId('sync-create-repo').click();

    await win.getByRole('button', { name: '← 上一步' }).click();
    await expect(win.getByTestId('sync-pick-alice/inkframe-sync')).toBeVisible();
    await win.getByRole('button', { name: '← 上一步' }).click();
    await win.getByRole('button', { name: '继续选择仓库' }).click();
    await win.getByTestId('sync-use-repo').click();
    await win.getByTestId('sync-pass-1').fill('short');
    await expect(win.getByText('口令至少 8 位')).toBeVisible();
    await win.getByTestId('sync-pass-1').fill('correct horse battery');
    await win.getByTestId('sync-pass-2').fill('correct horse battery');
    await win.getByTestId('sync-setup').click();

    await expect(win.getByTestId('sync-recovery-code')).toHaveText(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/, { timeout: 30_000 });
    await expect(win.getByTestId('sync-recovery-done')).toBeDisabled();
    await win.screenshot({ path: join(shots, 'sync-01-recovery.png') });
    await win.getByTestId('sync-recovery-saved').check();
    await win.getByTestId('sync-recovery-done').click();

    await expect(win.getByTestId('sync-manage')).toBeVisible();
    await expect(win.getByTestId('sync-state')).toContainText('已同步', { timeout: 30_000 });
    await expect(win.getByTestId('sync-log').locator('li').first()).toContainText('✓');
    await expect(win.getByTestId('sync-devices').locator('li')).toHaveCount(1);
    await win.screenshot({ path: join(shots, 'sync-02-manage.png') });
    expect([...gh.files('alice/inkframe-sync').keys()]).toEqual(expect.arrayContaining(['inkframe-sync.json', 'global.enc']));

    // 状态栏：离开设置页后仍能看到同步状态，点击回到同步页
    await win.getByRole('button', { name: '书库' }).first().click();
    await expect(win.getByTestId('sync-indicator')).toContainText('已同步');
    await win.getByTestId('sync-indicator').click();
    await expect(win.getByTestId('sync-manage')).toBeVisible();

    // 授权失效：状态栏提示需要处理
    gh.tokens.delete(TOKEN);
    await api(win, 'POST', '/v1/sync/now');
    await expect(win.getByTestId('sync-issue')).toContainText('GitHub 授权已失效', { timeout: 20_000 });
    await expect(win.getByTestId('sync-indicator')).toContainText('同步需要处理');
  } finally {
    await app.close();
    await gh.stop();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 8 });
  }
});
