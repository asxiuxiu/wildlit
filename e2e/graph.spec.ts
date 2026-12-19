import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeModel } from './fakeModel';
import { captureWindow } from './helpers';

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
      // 焦点恢复必须在正常前台窗口验证；后台离屏窗口在 Windows 上可能拒绝程序聚焦。
      INKFRAME_BACKGROUND_WINDOW: '0',
    },
  });
}

async function size(app: ElectronApplication, width: number, height: number, zoom = 1): Promise<void> {
  await app.evaluate(({ BrowserWindow }, args) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(args.width, args.height);
    target?.webContents.setZoomFactor(args.zoom);
  }, { width, height, zoom });
}

async function api<T>(win: Page, method: string, path: string, body?: unknown): Promise<T> {
  return win.evaluate(async ({ method, path, body }) => {
    const bridge = (window as unknown as { inkframe: { port: number; token: string } }).inkframe;
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': bridge.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }, { method, path, body });
}

async function ids(win: Page, prefix: string): Promise<string[]> {
  const values = await win.locator(`[data-testid^="${prefix}"]`).evaluateAll((elements, p) => elements.map((element) => element.getAttribute('data-testid')!.slice(p.length)), prefix);
  return values.sort();
}

async function noHorizontalOverflow(win: Page): Promise<void> {
  const overflow = await win.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test('拆书结果：实时看图、三视图同一套节点、证据跳转与返回、失配、布局持久化', async () => {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-graph-'));
  const model = await startFakeModel();
  let app = await launch(dataDir);
  try {
    let win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await size(app, 1440, 900);

    // 导入合成书
    await win.getByRole('button',{name:'书库',exact:true}).click();
    await win.getByTestId('import-book').click();
    await win.getByTestId('choose-file').click();
    await expect(win.getByText('识别章节')).toBeVisible({ timeout: 60_000 });
    await win.getByTestId('wizard-next').click();
    await win.getByTestId('wizard-confirm').click();
    await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行', { timeout: 60_000 });

    // 配置测试模型来源（假模型只证明工程路径）
    const source = await api<{ id: string }>(win, 'POST', '/v1/sources', { name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, apiKey: 'test-key', models: [{ id: 'fake-model', displayName: 'Fake', contextWindow: null }] });
    expect(source.id).toBeTruthy();
    await api(win, 'PUT', '/v1/settings/default-model', { sourceId: source.id, modelId: 'fake-model' });

    // 空态 → 开始分析
    await win.getByTestId('reader-analyze').click();
    await expect(win.getByTestId('analysis-empty')).toBeVisible();
    await win.getByTestId('analysis-empty').getByRole('button', { name: '开始分析' }).click();
    await expect(win.getByTestId('start-run-dialog')).toBeVisible();
    await win.getByRole('spinbutton', { name: '结束章' }).fill('2');
    // 深度：默认快速，切到深入后预算随之变化
    await expect(win.getByRole('radio', { name: /快速/ })).toBeChecked();
    await expect(win.getByTestId('start-run-dialog')).toContainText('60 步');
    await win.getByTestId('depth-deep').click();
    await expect(win.getByRole('radio', { name: /深入/ })).toBeChecked();
    await expect(win.getByTestId('start-run-dialog')).toContainText('100 步 · 读取 40 万字');
    await win.screenshot({ path: join(shots, 's3-00-start-deep.png') });
    await win.getByTestId('start-run').click();

    // 运行中：先看到真实读取状态，再看到节点逐个出现
    await expect(win.getByTestId('run-status')).toContainText(/运行中|已完成/);
    const counts: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      counts.push(await win.locator('[data-testid^="flow-node-"]').count());
      if ((await win.getByTestId('run-status').textContent())?.includes('已完成')) break;
      await win.waitForTimeout(250);
    }
    await win.screenshot({ path: join(shots, 's3-01-live.png') });
    await expect(win.getByTestId('run-status')).toContainText('已完成', { timeout: 30_000 });
    expect(new Set(counts.filter((count) => count > 0 && count < 7)).size).toBeGreaterThan(1);
    await expect(win.locator('[data-testid^="flow-node-"]')).toHaveCount(7);
    // 等待最终布局。7 张卡片必须同时可见，外沿留下空隙，避免卡片紧贴裁切线。
    await expect.poll(async () => win.evaluate(() => {
      const canvas = document.querySelector('[data-testid="graph-canvas"]');
      if (!canvas) return false;
      const box = canvas.getBoundingClientRect();
      const cards = Array.from(canvas.querySelectorAll('.react-flow__node'));
      return cards.length === 7 && cards.every((node) => {
        const rect = node.getBoundingClientRect();
        return rect.left >= box.left + 8 && rect.right <= box.right - 8 && rect.top >= box.top + 8 && rect.bottom <= box.bottom - 8;
      });
    }), { timeout: 5000 }).toBe(true);
    // 被拒绝的引文：调用行标「未创建」，图里没有这个节点
    await expect(win.getByTestId('run-dock').getByText('未创建')).toBeVisible();
    await expect(win.locator('.index-item[data-current="true"]').getByTestId('run-depth')).toHaveText('·深入');
    await expect(win.getByText('这条引文不存在')).toHaveCount(1);
    await win.screenshot({ path: join(shots, 's3-02-flow-dark.png') });

    // 三视图共享同一套节点 id（GRAPH-008）
    const flowIds = await ids(win, 'flow-node-');
    await expect(win.getByTestId('view-tab-4')).toHaveCount(0);
    await win.keyboard.press('4');
    await expect(win.getByTestId('graph-canvas')).toBeVisible();
    await win.keyboard.press('1');
    await expect(win.getByTestId('structure-tree')).toBeVisible();
    await expect(win.locator('[data-testid^="tree-node-"]')).toHaveCount(flowIds.length);
    const treeIds = await ids(win, 'tree-node-');
    await win.screenshot({ path: join(shots, 's3-03-tree.png') });
    await win.keyboard.press('3');
    await expect(win.getByTestId('node-table')).toBeVisible();
    await expect(win.locator('[data-testid^="table-row-"]')).toHaveCount(flowIds.length);
    const tableIds = await ids(win, 'table-row-');
    await win.screenshot({ path: join(shots, 's3-04-table.png') });
    expect(treeIds).toEqual(flowIds);
    expect(tableIds).toEqual(flowIds);

    // 选中多证据节点 → 跳原文：高亮、距顶约 120px
    await win.keyboard.press('2');
    const opening = win.locator('.node-card').filter({ hasText: '夜色与铁锈味切入' });
    await opening.click();
    await expect(win.getByTestId('node-inspector')).toContainText('夜色与铁锈味切入');
    await expect(win.getByTestId('node-question')).toHaveText('回答开篇第一段用什么把读者按进故事里？');
    const viewportBefore = await win.locator('.react-flow__viewport').getAttribute('style');
    await win.getByTestId('evidence-jump-0').click();
    await expect(win.getByTestId('evidence-highlight')).toBeVisible();
    await expect(win.getByTestId('evidence-position')).toContainText('证据 1 / 2');
    const offset = await win.evaluate(() => {
      const box = document.querySelector('.evidence-box')!.getBoundingClientRect();
      const scroller = document.querySelector('[data-testid="reader-scroll"]')!.getBoundingClientRect();
      return box.top - scroller.top;
    });
    expect(offset).toBeGreaterThan(100);
    expect(offset).toBeLessThan(160);
    await win.screenshot({ path: join(shots, 's3-05-jump.png') });

    // ] 切到下一条证据，阅读器跟着走
    await win.keyboard.press(']');
    await expect(win.getByTestId('evidence-position')).toContainText('证据 2 / 2');

    // Backspace 返回：视图、选中、画布位置还原
    await win.keyboard.press('Backspace');
    await expect(win.getByTestId('analysis-page')).toBeVisible();
    await expect(win.getByTestId('node-inspector')).toContainText('夜色与铁锈味切入');
    await expect(win.locator('.node-card[data-selected="true"]')).toContainText('夜色与铁锈味切入');
    expect(await win.locator('.react-flow__viewport').getAttribute('style')).toBe(viewportBefore);

    await win.getByTestId('evidence-jump-0').click();
    await expect(win.getByTestId('evidence-highlight')).toBeVisible();
    await win.getByRole('button', { name: '后退', exact: true }).click();
    await expect(win.locator('.node-card[data-selected="true"]')).toContainText('夜色与铁锈味切入');
    await expect(win.getByRole('button', { name: '前进', exact: true })).toBeEnabled();
    expect(await win.locator('.react-flow__viewport').getAttribute('style')).toBe(viewportBefore);

    // 两侧面板收起后边缘留展开入口；双击卡片打开详情，右栏收起时自动展开
    await win.getByRole('button', { name: '收起分析索引' }).click();
    await expect(win.getByTestId('reveal-sidebar')).toBeFocused();
    await win.getByTestId('reveal-sidebar').click();
    await expect(win.getByRole('button', { name: '收起分析索引' })).toBeVisible();
    await expect(win.getByTestId('reveal-sidebar')).toHaveCount(0);
    await win.getByRole('button', { name: '收起卡片详情' }).click();
    await expect(win.getByTestId('reveal-inspector')).toBeVisible();
    await win.getByTestId('reveal-inspector').click();
    await expect(win.getByRole('button', { name: '收起卡片详情' })).toBeVisible();
    await win.getByRole('button', { name: '收起卡片详情' }).click();
    await win.locator('.node-card').filter({ hasText: '醒来的他' }).dblclick();
    await expect(win.getByTestId('analysis-page')).toBeVisible();
    await expect(win.getByTestId('reveal-inspector')).toHaveCount(0);
    await expect(win.getByTestId('node-inspector')).toContainText('醒来的他');
    await win.screenshot({ path: join(shots, 's3-05b-reveal.png') });

    // 手工改库制造失配：显示「待定位」+ 快照，不跳转
    const Database = require(join(repoRoot, 'packages', 'db', 'node_modules', 'better-sqlite3')) as new (file: string) => { prepare: (sql: string) => { run: (...args: unknown[]) => unknown }; close: () => void };
    const db = new Database(join(dataDir, 'inkframe.db'));
    db.prepare("UPDATE evidence SET char_start = char_start + 2 WHERE node_id IN (SELECT id FROM node WHERE title = '醒来的他')").run();
    db.close();
    await win.reload();
    await win.waitForLoadState('domcontentloaded');
    await win.getByRole('button',{name:'书库',exact:true}).click();
    await win.locator('.library-resume').click();
    await win.getByTestId('reader-analyze').click();
    const protagonist = win.locator('.node-card').filter({ hasText: '醒来的他' });
    await expect(protagonist).toContainText('1 待定位');
    await protagonist.click();
    await expect(win.getByTestId('evidence-row-0')).toContainText('待定位');
    await expect(win.getByTestId('evidence-jump-0')).toHaveCount(0);
    await win.getByTestId('evidence-mismatch-0').click();
    await expect(win.getByTestId('mismatch-dialog')).toContainText('保存的原始引文');
    await win.screenshot({ path: join(shots, 's3-06-mismatch.png') });
    await win.keyboard.press('Escape');
    await expect(win.getByTestId('mismatch-dialog')).toHaveCount(0);
    await expect(win.getByTestId('analysis-page')).toBeVisible();

    // 明暗切换不重置现场
    await win.getByRole('button', { name: '切换为浅色模式' }).click();
    await expect(win.locator('html')).toHaveAttribute('data-mode', 'light');
    await expect(win.getByTestId('node-inspector')).toContainText('醒来的他');
    await win.screenshot({ path: join(shots, 's3-07-flow-light.png') });

    // 窄窗与 200% 缩放：无横向溢出
    await size(app, 1024, 640);
    await win.waitForTimeout(300);
    await noHorizontalOverflow(win);
    await win.screenshot({ path: join(shots, 's3-08-1024.png') });
    await size(app, 1440, 900, 2);
    await win.waitForTimeout(300);
    await noHorizontalOverflow(win);
    await captureWindow(app, join(shots, 's3-09-zoom200.png'));
    await expect(win.getByRole('toolbar', { name: '筛选' })).toBeVisible();
    await win.locator('.call-open').last().press('Enter');
    await expect(win.getByRole('dialog', { name: '调用详情' })).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(win.getByRole('dialog', { name: '调用详情' })).toHaveCount(0);
    await size(app, 1440, 900, 1);
    await win.getByRole('button', { name: '切换为深色模式' }).click();

    // 关闭再打开：画布位置与上次一致（读 view_state，不重排）
    await win.waitForTimeout(800);
    const savedViewport = await win.locator('.react-flow__viewport').getAttribute('style');
    const savedCard = await win.locator('.react-flow__node').first().getAttribute('style');
    await app.close();
    app = await launch(dataDir);
    win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await size(app, 1440, 900);
    await win.getByRole('button',{name:'书库',exact:true}).click();
    await win.locator('.library-resume').click();
    await win.getByTestId('reader-analyze').click();
    await expect(win.locator('.react-flow__node').first()).toBeVisible();
    expect(await win.locator('.react-flow__viewport').getAttribute('style')).toBe(savedViewport);
    expect(await win.locator('.react-flow__node').first().getAttribute('style')).toBe(savedCard);

    const remove = win.getByRole('button', { name: /^删除分析 ·/ });
    await remove.click();
    const dialog = win.getByRole('dialog', { name: '删除这条分析记录？' });
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(remove).toBeFocused();
    await remove.click();
    await win.screenshot({ path: join(shots, 's3-10-delete.png'), animations: 'disabled' });
    await win.route('**/v1/runs/*', (route) => route.request().method() === 'DELETE' ? route.abort() : route.continue());
    await dialog.getByText('确认删除').click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await win.unroute('**/v1/runs/*');
    await dialog.getByText('确认删除').click();
    await expect(win.getByTestId('analysis-empty')).toBeVisible();
    await expect(remove).toHaveCount(0);
    await expect(win.getByRole('heading', { name: '范围' })).toHaveCount(0);
    await expect(win.getByTestId('new-run')).toBeFocused();
  } finally {
    await app.close().catch(() => undefined);
    await model.close();
  }
});
