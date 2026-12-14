import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

const electronPath = require('electron') as unknown as string;

const repoRoot = resolve(__dirname, '..');
const mainPath = join(repoRoot, 'apps', 'desktop', 'dist', 'main.js');
const fixture = join(repoRoot, 'fixtures', 'synthetic', 'utf8-5ch.txt');
const shots = join(repoRoot, 'e2e', '.artifacts', 'shots');

function launch(dataDir: string): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronPath,
    args: [mainPath],
    env: {
      ...process.env,
      INKFRAME_DATA_DIR: dataDir,
      INKFRAME_USER_DATA: join(dataDir, 'profile'),
      INKFRAME_E2E_FIXTURE: fixture,
    },
  });
}

test('书库与阅读：导入合成书、拆分合并重命名、阅读与位置恢复', async () => {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-'));

  const app = await launch(dataDir);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(1280, 820);
    target?.webContents.setZoomFactor(1);
  });

  await expect(win.getByTestId('import-book')).toBeVisible();
  await win.screenshot({ path: join(shots, '01-library-empty.png') });

  await win.getByTestId('import-book').click();
  await win.getByTestId('choose-file').click();
  await expect(win.getByText('识别章节')).toBeVisible({ timeout: 60_000 });
  await win.screenshot({ path: join(shots, '02-import-meta.png') });

  await win.getByTestId('wizard-next').click();
  await expect(win.getByTestId('chapter-row-1')).toBeVisible();
  await win.screenshot({ path: join(shots, '03-chapter-list.png') });

  // 拆分第 1 章
  await win.getByTestId('chapter-row-1').click();
  const paragraph = win
    .locator('[data-testid^="preview-block-"]')
    .filter({ hasText: '夜色' })
    .first();
  await paragraph.click();
  await win.getByTestId('chapter-split').click();
  await expect(win.getByTestId('chapter-row-7')).toBeVisible();
  await win.screenshot({ path: join(shots, '04-after-split.png') });

  // 合并回去
  await win.getByTestId('chapter-row-1').click();
  await win.getByTestId('chapter-row-2').click({ modifiers: ['Shift'] });
  await win.getByTestId('chapter-merge').click();
  await expect(win.getByTestId('chapter-row-7')).toHaveCount(0);

  // 重命名第 4 章
  await win.getByTestId('chapter-row-4').click();
  await win.getByTestId('chapter-rename').click();
  const rename = win.locator('input.rename-input');
  await rename.fill('第4章 改过的标题');
  await rename.press('Enter');

  await win.getByTestId('wizard-confirm').click();
  await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行', { timeout: 60_000 });
  await win.screenshot({ path: join(shots, '05-reader.png') });

  // 键盘：→ 下一章，← 上一章
  await win.keyboard.press('ArrowRight');
  await expect(win.getByTestId('chapter-title')).toHaveText('第2章 骨笼');
  await win.keyboard.press('ArrowLeft');
  await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行');

  const chapterSearch = win.getByRole('searchbox', { name: '查找章节' });
  await chapterSearch.fill('骨笼');
  await expect(win.getByTestId('tree-chapter-1')).toHaveCount(0);
  await chapterSearch.fill('３');
  await chapterSearch.press('Enter');
  await expect(win.getByTestId('chapter-title')).toHaveText('第3章 铁锈');
  await expect(win.locator('.reader-page p').first()).toBeVisible();
  await win.getByRole('button', { name: '返回书库' }).click();
  await expect(win.locator('.book-position')).toContainText('读到第 3 章');
  await win.keyboard.press('ControlOrMeta+f');
  const librarySearch = win.getByRole('searchbox', { name: '搜索书名' });
  await expect(librarySearch).toBeFocused();
  await librarySearch.fill('没有这本书');
  await expect(win.getByText('没有匹配的书')).toBeVisible();
  await librarySearch.fill('UTF8');
  await librarySearch.press('Enter');
  await expect(win.getByTestId('chapter-title')).toHaveText('第3章 铁锈');

  // 跳到第 4 章，等待阅读位置写入
  await win.getByTestId('tree-chapter-4').click();
  await expect(win.getByTestId('chapter-title')).toHaveText('第4章 改过的标题');
  await win.waitForTimeout(1200);

  // 排版：宽屏常驻右侧，字号改到 20，重开后应保持
  await expect(win.locator('.typography-settings')).toBeVisible();
  const sizeSlider = win.locator('.typography-settings input[type="range"]').first();
  await sizeSlider.focus();
  await win.keyboard.press('ArrowRight');
  await win.keyboard.press('ArrowRight');
  await expect(win.locator('.typography-settings label').first()).toContainText('20');
  await win.waitForTimeout(800);
  await win.getByRole('button', { name: '切换为浅色模式' }).click();
  await expect(win.locator('html')).toHaveAttribute('data-mode', 'light');
  await win.screenshot({ path: join(shots, '06-chapter4-light.png') });
  await win.getByRole('button', { name: '切换为深色模式' }).click();
  await expect(win.locator('html')).toHaveAttribute('data-mode', 'dark');
  await expect(win.getByTestId('chapter-title')).toHaveText('第4章 改过的标题');
  await win.screenshot({ path: join(shots, '06-chapter4.png') });

  await win.getByRole('button', { name: '搜索', exact: true }).click();
  await win.getByRole('textbox', { name: '搜索词' }).fill('第4章 的第1段');
  await expect(win.locator('.search-hit').first()).toBeVisible();
  await win.locator('.search-hit').first().click();
  await expect(win.locator('.search-panel')).toHaveCount(0);
  await expect(win.getByTestId('chapter-title')).toHaveText('第4章 改过的标题');

  // 1024×640 + 200% 缩放：不应出现横向滚动
  await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(1024, 640);
    target?.webContents.setZoomFactor(2);
  });
  await win.evaluate(() => window.dispatchEvent(new Event('resize')));
  await win.waitForTimeout(800);
  const overflow = await win.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  const nextButton = win.getByRole('button', { name: '下一章' }).first();
  await expect(nextButton).toBeVisible();
  const headBox = await win.locator('.reader-head').boundingBox();
  const nextBox = await nextButton.boundingBox();
  expect(headBox && nextBox && nextBox.x + nextBox.width <= headBox.x + headBox.width + 1).toBe(true);
  const typographyButton = win.getByRole('button', { name: '排版', exact: true });
  await expect(typographyButton).toBeVisible();
  const typographyBox = await typographyButton.boundingBox();
  expect(headBox && typographyBox && typographyBox.x + typographyBox.width <= headBox.x + headBox.width + 1).toBe(true);
  await typographyButton.click();
  await expect(win.getByRole('dialog', { name: '阅读排版' })).toBeVisible();
  await expect(win.getByRole('dialog', { name: '阅读排版' }).locator('.typography-settings')).toBeVisible();
  await win.getByRole('button', { name: '关闭抽屉' }).click({ position: { x: 5, y: 5 } });
  await expect(win.getByRole('dialog', { name: '阅读排版' })).toHaveCount(0);
  await win.getByRole('button', { name: '切换章节目录' }).click();
  await expect(win.getByRole('dialog', { name: '章节目录' })).toBeVisible();
  await win.getByRole('dialog', { name: '章节目录' }).getByTestId('tree-chapter-4').click();
  await expect(win.getByRole('dialog', { name: '章节目录' })).toHaveCount(0);
  await win.getByRole('button', { name: '切换章节目录' }).click();
  await expect(win.getByRole('dialog', { name: '章节目录' })).toBeVisible();
  await win.getByRole('button', { name: '关闭抽屉' }).click({ position: { x: 5, y: 5 } });
  await expect(win.getByRole('dialog', { name: '章节目录' })).toHaveCount(0);
  await win.screenshot({ path: join(shots, '08-zoom200.png') });
  await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.webContents.setZoomFactor(1);
    target?.setSize(1280, 820);
  });
  await win.waitForTimeout(400);

  await app.close();

  // 重开：直接回到上次的书与章节
  const app2 = await launch(dataDir);
  const win2 = await app2.firstWindow();
  await win2.waitForLoadState('domcontentloaded');
  await app2.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(1280, 820);
    target?.webContents.setZoomFactor(1);
  });
  await expect(win2.getByTestId('chapter-title')).toHaveText('第4章 改过的标题', {
    timeout: 60_000,
  });
  await expect(win2.getByText('字号 20')).toBeVisible();
  await win2.screenshot({ path: join(shots, '07-restored.png') });

  // 重开后再读一章，验证位置持续可用
  await win2.keyboard.press('ArrowRight');
  await expect(win2.getByTestId('chapter-title')).toHaveText('第5章 终局');
  await app2.close();
});
