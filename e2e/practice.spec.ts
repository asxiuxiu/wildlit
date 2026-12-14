import { execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeModel } from './fakeModel';

const electronPath = require('electron') as unknown as string;
const repoRoot = resolve(__dirname, '..');
const mainPath = join(repoRoot, 'apps', 'desktop', 'dist', 'main.js');
const fixture = join(repoRoot, 'fixtures', 'synthetic', 'utf8-5ch.txt');
const shots = join(repoRoot, 'e2e', '.artifacts', 'shots');

function launch(dataDir: string): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronPath,
    args: [mainPath],
    env: { ...process.env, INKFRAME_DATA_DIR: dataDir, INKFRAME_USER_DATA: join(dataDir, 'profile'), INKFRAME_E2E_FIXTURE: fixture },
  });
}

/** 强杀：连同本地服务子进程一起结束，不给任何保存的机会 */
function kill(app: ElectronApplication): void {
  const pid = app.process().pid;
  if (!pid) return;
  if (process.platform === 'win32') execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
  else process.kill(-pid, 'SIGKILL');
}

async function size(app: ElectronApplication, width: number, height: number, zoom = 1): Promise<void> {
  await app.evaluate(({ BrowserWindow }, args) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(args.width, args.height);
    target?.webContents.setZoomFactor(args.zoom);
  }, { width, height, zoom });
}

async function api<T>(win: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  return win.evaluate(async ({ method, path, body }) => {
    const bridge = (window as unknown as { inkframe: { port: number; token: string } }).inkframe;
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': bridge.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  }, { method, path, body });
}

async function noHorizontalOverflow(win: Page): Promise<void> {
  const overflow = await win.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const card = (win: Page, title: string) => win.locator('.node-card', { hasText: title });

test('练习：从卡片创建练习、空白作答、自动保存与强杀恢复、提交反馈三段、定位、防预填与防代写、多选入口', async () => {
  test.setTimeout(150_000);
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-practice-'));
  const model = await startFakeModel(30, 30);
  let app = await launch(dataDir);
  try {
    let win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await size(app, 1440, 900);

    // ── 准备：导入、配置假模型、跑一次两章分析 ──
    await win.getByTestId('import-book').click();
    await win.getByTestId('choose-file').click();
    await expect(win.getByText('识别章节')).toBeVisible({ timeout: 60_000 });
    await win.getByTestId('wizard-next').click();
    await win.getByTestId('wizard-confirm').click();
    await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行', { timeout: 60_000 });
    const source = (await api<{ id: string }>(win, 'POST', '/v1/sources', { name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, apiKey: 'test-key', models: [{ id: 'fake-model', displayName: 'Fake', contextWindow: null }] })).data;
    await api(win, 'PUT', '/v1/settings/default-model', { sourceId: source.id, modelId: 'fake-model' });
    await win.getByTestId('reader-analyze').click();
    await win.getByTestId('analysis-empty').getByRole('button', { name: '开始分析' }).click();
    await win.getByRole('spinbutton', { name: '结束章' }).fill('2');
    await win.getByTestId('start-run').click();
    await expect(win.getByTestId('run-status')).toContainText('已完成', { timeout: 60_000 });

    // ── 验收 1：从「期待」节点点「针对此内容练习」，显示来源、目标、产物类型、限制 ──
    await expect(card(win, '被数到的会是谁')).toBeVisible({ timeout: 60_000 });
    await card(win, '被数到的会是谁').dispatchEvent('click');
    await win.getByTestId('inspector-tab-practice').click();
    await win.getByTestId('practice-from-node').click();
    const create = win.getByTestId('create-exercise');
    await expect(win.getByTestId('create-source')).toHaveText('期待 · 被数到的会是谁');
    await expect(win.getByTestId('create-source-detail')).toContainText('证据 1 条');
    await expect(win.getByTestId('create-goal')).toHaveValue(/被数到的会是谁/);
    await expect(win.getByTestId('create-kind-opening')).toBeChecked();
    await expect(create).toContainText('不使用：金手指');
    await expect(create).toContainText('期待链');
    await win.screenshot({ path: join(shots, 's5-01-create.png') });

    // ── 验收 2：确认进入作答，作答区为空 ──
    await win.getByTestId('create-start').click();
    await expect(win.getByTestId('attempt-page')).toBeVisible();
    for (const key of ['opening', 'protagonist', 'desire', 'predicament', 'firstConflict', 'infoDelivery', 'expectation', 'hook']) {
      await expect(win.getByTestId(`opening-${key}`)).toHaveValue('');
    }
    await expect(win.getByTestId('feedback-panel')).toContainText('提交后，反馈会出现在这里');

    // ── 验收 8：往作答接口直接塞预填内容 → 400 ──
    const exerciseId = (await api<Array<{ id: string; attempts: Array<{ id: string }> }>>(win, 'GET', '/v1/exercises')).data[0]!.id;
    const prefill = await api<{ error: { code: string } }>(win, 'POST', `/v1/exercises/${exerciseId}/attempts`, { content: { fields: { opening: 'AI 写好的开篇', protagonist: '', desire: '', predicament: '', firstConflict: '', infoDelivery: '', expectation: '', hook: '' } } });
    expect(prefill.status).toBe(400);
    expect(prefill.data.error.code).toBe('PREFILL_REJECTED');

    // ── 验收 3：可编辑、自动保存；强杀进程后恢复 ──
    await win.getByTestId('opening-opening').fill('他醒来时嘴里全是铁锈味。');
    await win.getByTestId('opening-protagonist').fill('泥水里的少年');
    await win.getByTestId('opening-expectation').fill('是谁在数数');
    await win.getByTestId('opening-expectation').blur();
    await expect(win.getByTestId('save-state')).toContainText('自动保存于');
    await win.screenshot({ path: join(shots, 's5-02-attempt.png') });
    kill(app);

    app = await launch(dataDir);
    win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await size(app, 1440, 900);
    // 强杀前保存的 API Key 仍可解：下面的提交直接拿到模型反馈
    expect((await api<Array<{ id: string; keyUnreadable?: boolean; hasKey: boolean }>>(win, 'GET', '/v1/sources')).data.find((item) => item.id === source.id)).toMatchObject({ hasKey: true, keyUnreadable: false });
    await win.getByRole('button', { name: '练习', exact: true }).click();
    await win.getByTestId(`practice-row-${exerciseId}`).click();
    await expect(win.getByTestId('opening-opening')).toHaveValue('他醒来时嘴里全是铁锈味。');
    await expect(win.getByTestId('opening-expectation')).toHaveValue('是谁在数数');

    // ── 验收 4、6：提交 → 硬性条件逐条列明，结构 / 主观随后出现 ──
    await win.getByTestId('attempt-submit').click();
    await win.getByRole('button', { name: '仍然提交' }).click();
    const hard = win.getByTestId('feedback-hard');
    await expect(hard).toContainText('1 项未满足');
    await expect(hard).toContainText('8 个字段都已填写：实际 3/8 已填');
    await expect(hard).toContainText('要求 8/8');
    await expect(win.getByTestId('opening-opening')).toHaveAttribute('readonly', '');
    await expect(win.getByTestId('feedback-structural')).toContainText('期待缺少前面的铺垫', { timeout: 20_000 });
    await expect(win.getByTestId('feedback-subjective')).toContainText('主观');
    await expect(win.getByTestId('feedback-gaps')).toContainText('首个冲突还没写');
    // ── 验收 7：示范正文被防代写扫描丢弃，界面只说丢了几条 ──
    await expect(win.getByTestId('feedback-panel')).not.toContainText('铁链拖地');
    await expect(win.getByTestId('feedback-dropped')).toContainText('1 条');
    await expect(win.getByTestId('feedback-panel')).not.toContainText(/评分|星级|\d+ ?分/);
    await win.screenshot({ path: join(shots, 's5-03-feedback.png') });

    // ── 验收 5：点「定位」落到具体字段并高亮 ──
    await win.getByTestId('feedback-structural').getByTestId('feedback-locate').click();
    const expectationRow = win.locator('[data-target="field:expectation"]');
    await expect(expectationRow).toHaveAttribute('data-located', 'true');
    await expect(win.getByTestId('opening-expectation')).toBeFocused();
    await win.getByTestId('feedback-hard').getByTestId('feedback-locate').click();
    await expect(win.locator('[data-target="field:desire"]')).toHaveAttribute('data-located', 'true');

    // 窄屏与 200% 缩放：不横向溢出，要求与反馈成为抽屉
    await size(app, 1024, 768);
    await noHorizontalOverflow(win);
    await size(app, 1280, 800, 2);
    await noHorizontalOverflow(win);
    await win.getByRole('button', { name: '打开反馈' }).click();
    await expect(win.getByRole('dialog', { name: '反馈' })).toBeVisible();
    await win.keyboard.press('Escape');
    await size(app, 1440, 900);

    // 再练一轮：从空白开始
    await win.getByTestId('next-round').click();
    await expect(win.getByTestId('opening-opening')).toHaveValue('');
    await expect(win.getByTestId('practice-sidebar')).toContainText('第 2 轮');

    // ── 图谱多选：Ctrl+点击两个节点 → 以所选节点组成练习 ──
    await win.getByTestId('practice-sidebar').getByRole('button', { name: '回到来源卡片' }).click();
    await expect(win.getByTestId('node-inspector')).toBeVisible();
    await card(win, '夜色与铁锈味切入').click({ modifiers: ['ControlOrMeta'] });
    await card(win, '第一章末的计数未停').dispatchEvent('click', process.platform === 'darwin' ? { metaKey: true } : { ctrlKey: true });
    await expect(win.getByTestId('pick-bar')).toContainText('已选 3 张卡片');
    await win.getByTestId('pick-practice').click();
    await expect(win.getByTestId('create-source')).toContainText('期待 · 被数到的会是谁 / 开篇方式');
    await expect(win.getByTestId('create-goal')).toHaveValue(/组合/);
    await win.getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('analysis-page')).toBeVisible();
  } finally {
    await app.close().catch(() => undefined);
    await model.close();
  }
});
