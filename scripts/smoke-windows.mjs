import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const base = mkdtempSync(join(tmpdir(), 'inkframe-package-check-'));
const application = await electron.launch({
  executablePath: process.env.INKFRAME_PACKAGED_EXE ?? join(root, 'release', 'win-unpacked', 'InkFrame.exe'),
  env: {
    ...process.env,
    INKFRAME_USER_DATA: join(base, 'profile'),
    INKFRAME_DATA_DIR: join(base, 'data'),
    INKFRAME_CONFIG_DIR: join(base, 'models'),
    INKFRAME_E2E_FIXTURE: join(root, 'fixtures', 'synthetic', 'utf8-5ch.txt'),
    INKFRAME_BACKGROUND_WINDOW: '1',
  },
});
try {
  const page = await application.firstWindow({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: '创作首页', exact: true })).toBeVisible();
  if (process.env.INKFRAME_SIGNED_RELEASE === '1') {
    const state = await page.evaluate(() => window.inkframe.updates());
    if (state?.mode !== 'manual' || state.phase !== 'idle') throw new Error('正式版更新服务未正确加载。');
  }
  await page.getByTestId('import-book').click();
  await page.getByTestId('choose-file').click();
  await page.getByTestId('wizard-next').click();
  await page.getByTestId('wizard-confirm').click();
  await expect(page.getByTestId('chapter-title')).toHaveText('第1章 夜行');
  await page.getByTestId('reader-analyze').click();
  await page.getByTestId('analysis-empty').getByRole('button', { name: '开始分析' }).click();
  await expect(page.getByText('黄金三章', { exact: true })).toBeVisible();
  if (readFileSync(join(base, 'data', 'inkframe.db')).length === 0) throw new Error('工作区数据库为空。');
  console.log('安装包冒烟检查通过：启动本地服务、导入 TXT、打开分析并加载内置镜头。');
} finally {
  await application.close();
}
