import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type Page } from '@playwright/test';

const repoRoot = resolve(__dirname, '..');
const electronPath = require('electron') as unknown as string;
const mainPath = join(repoRoot, 'apps', 'desktop', 'dist', 'main.js');
const corpus = join(repoRoot, 'corpus', '《极道天魔》作者：滚开.txt');
const shots = join(repoRoot, 'e2e', '.artifacts', 'shots');
const { findDevModel } = require(join(repoRoot, 'packages', 'server', 'dist', 'presets')) as typeof import('../packages/server/src/presets');
const { defaultDataDir } = require(join(repoRoot, 'packages', 'server', 'dist', 'main')) as typeof import('../packages/server/src/main');
const model = findDevModel(defaultDataDir());

async function api<T>(win: Page, method: string, path: string, body?: unknown): Promise<T> {
  return win.evaluate(async ({ method, path, body }) => {
    const bridge = (window as unknown as { inkframe: { port: number; token: string } }).inkframe;
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': bridge.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }, { method, path, body });
}

test.skip(!existsSync(corpus) || model === null, '本机没有 dev key 或真实书，跳过真实模型跑测');

async function withRealBook(check: (win: Page) => Promise<void>) {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-real-ui-'));
  const app = await electron.launch({
    executablePath: electronPath,
    args: [mainPath],
    env: { ...process.env, INKFRAME_DATA_DIR: dataDir, INKFRAME_USER_DATA: join(dataDir, 'profile'), INKFRAME_E2E_FIXTURE: corpus },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await app.evaluate(({ BrowserWindow }) => { const target = BrowserWindow.getAllWindows()[0]; target?.setSize(1440, 900); target?.webContents.setZoomFactor(1); });

    await win.getByRole('button',{name:'书库',exact:true}).click();
    await win.getByTestId('import-book').click();
    await win.getByTestId('choose-file').click();
    await expect(win.getByText('识别章节')).toBeVisible({ timeout: 90_000 });
    await win.getByTestId('wizard-next').click();
    await win.getByTestId('wizard-confirm').click();
    await expect(win.getByTestId('chapter-title')).toBeVisible({ timeout: 90_000 });

    // 密钥只经本地服务加密保存，不打印
    const source = await api<{ id: string }>(win, 'POST', '/v1/sources', { name: model!.label, protocol: model!.protocol, baseUrl: model!.baseUrl, apiKey: model!.apiKey, models: [{ id: model!.modelId, displayName: model!.modelId, contextWindow: null }] });
    expect(source.id).toBeTruthy();
    await api(win, 'PUT', '/v1/settings/default-model', { sourceId: source.id, modelId: model!.modelId });
    await check(win);
  } finally {
    await app.close().catch(() => undefined);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

test('真实模型 · 选段问曲名、回原文并追问', async () => {
  await withRealBook(async win => {
    const paragraph = win.locator('[data-block-id]').filter({ hasText: '三会传' }).first();
    await paragraph.scrollIntoViewIfNeeded();
    await paragraph.evaluate(element => {
      const text = element.firstChild!;
      const start = text.textContent!.indexOf('三会传');
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + 3);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await win.getByTestId('selection-ask').click();
    await expect(win.getByTestId('ask-passage')).toHaveText('三会传');
    await win.getByTestId('ask-question').fill('三会转是什么意思啊？');
    await win.getByTestId('start-run').click();
    await expect(win.getByTestId('run-status')).toContainText('回答已完成', { timeout: 180_000 });
    await expect(win.getByTestId('reading-answer')).toHaveCount(1);
    await expect(win.getByTestId('reading-question')).toContainText('第 34 段起');
    await expect(win.getByTestId('graph-canvas')).toHaveCount(0);
    await win.screenshot({ path: join(shots, 'real-ask.png'), scale: 'css' });
    await win.getByTestId('answer-source').first().click();
    await expect(win.getByTestId('evidence-highlight')).toBeVisible();
    await win.keyboard.press('Backspace');
    await win.getByRole('button', { name: '继续追问' }).click();
    await win.getByTestId('composer-input').fill('那“三会”具体指哪三次？书里说了吗？');
    await win.getByTestId('composer-send').click();
    await expect(win.locator('.msg[data-role="ai"][data-status="complete"]')).toHaveCount(1, { timeout: 120_000 });
    await win.screenshot({ path: join(shots, 'real-ask-follow-up.png'), scale: 'css' });
  });
});

test(`真实模型 · 界面边跑边看（${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, async () => {
  await withRealBook(async win => {
    await win.getByTestId('reader-analyze').click();
    await win.getByTestId('analysis-empty').getByRole('button', { name: '开始分析' }).click();
    await win.getByTestId('start-run').click();
    await expect(win.getByTestId('run-status')).toContainText('运行中');

    const started = Date.now();
    const seen: number[] = [];
    let status = '';
    while (Date.now() - started < 15 * 60_000) {
      await win.waitForTimeout(3000);
      seen.push(await win.locator('[data-testid^="flow-node-"]').count());
      status = (await win.getByTestId('run-status').textContent()) ?? '';
      if (seen.length === 20) await win.screenshot({ path: join(shots, 'real-01-live.png') });
      if (!status.includes('运行中') && !status.includes('暂停') && !status.includes('等待')) break;
    }
    console.log(`[real-ui] ${status} · ${Math.round((Date.now() - started) / 1000)} s · 节点数变化 ${[...new Set(seen)].join(' → ')}`);
    expect(status).toContain('已完成');
    // 节点随真实工具事件逐步出现，而不是结束时一次出现
    expect(new Set(seen.filter((count) => count > 0)).size).toBeGreaterThan(1);
    await win.waitForTimeout(1500);
    await win.screenshot({ path: join(shots, 'real-02-done.png') });

    const flowIds = (await win.locator('[data-testid^="flow-node-"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!.slice(10)))).sort();
    expect(flowIds.length).toBeGreaterThanOrEqual(7);
    await win.keyboard.press('3');
    const tableIds = (await win.locator('[data-testid^="table-row-"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!.slice(10)))).sort();
    expect(tableIds).toEqual(flowIds);
    await win.screenshot({ path: join(shots, 'real-03-table.png') });

    await win.keyboard.press('2');
    await win.locator('.node-card').first().click();
    await win.getByTestId('evidence-jump-0').click();
    await expect(win.getByTestId('evidence-highlight')).toBeVisible();
    await win.screenshot({ path: join(shots, 'real-04-jump.png') });
    await win.keyboard.press('Backspace');
    await expect(win.getByTestId('node-inspector')).toBeVisible();

    // 讨论：在桌面应用里和真实模型讨论这个节点：快捷提问预填 → 发送 → 流式回复 → 引用可跳或标未定位
    await win.getByTestId('quick-basis').click();
    await expect(win.getByTestId('composer-input')).toBeFocused();
    await win.getByTestId('composer-send').click();
    await expect(win.getByTestId('msg-user')).toHaveCount(1);
    await expect(win.getByTestId('discussion-stop')).toBeVisible();
    await win.screenshot({ path: join(shots, 'real-05-discuss-live.png') });
    await expect(win.getByTestId('composer-send')).toBeVisible({ timeout: 120_000 });
    await expect(win.locator('.msg[data-role="ai"][data-status="complete"]')).toHaveCount(1);
    const refs = await win.locator('.msg-ref').count();
    const located = await win.locator('.msg-ref[data-located="true"]').count();
    console.log(`[real-ui] 讨论回复引用 ${located}/${refs} 已定位`);
    await win.screenshot({ path: join(shots, 'real-06-discuss-done.png') });
    if (located > 0) {
      await win.getByTestId('ref-jump-0').click().catch(() => undefined);
      await expect(win.getByTestId('return-bar')).toBeVisible();
      await win.keyboard.press('Backspace');
      await expect(win.getByTestId('discussion-panel')).toBeVisible();
    }

    await expect(win.getByTestId('inspector-tab-practice')).toHaveCount(0);
  });
});
