import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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

async function size(app: ElectronApplication, width: number, height: number, zoom = 1): Promise<void> {
  await app.evaluate(({ BrowserWindow }, args) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(args.width, args.height);
    target?.webContents.setZoomFactor(args.zoom);
  }, { width, height, zoom });
}

async function api<T>(win: Page, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> {
  return win.evaluate(async ({ method, path, body, headers }) => {
    const bridge = (window as unknown as { inkframe: { port: number; token: string } }).inkframe;
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': bridge.token, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  }, { method, path, body, headers });
}

async function captureWindow(app: ElectronApplication, file: string): Promise<void> {
  const data = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toPNG().toString('base64'));
  writeFileSync(file, Buffer.from(data, 'base64'));
}

async function noHorizontalOverflow(win: Page): Promise<void> {
  const overflow = await win.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

type Graph = { runId: string; nodes: Array<{ id: string; title: string; type: string; summary: string; updatedAt: string; review: string; validity: string }>; evidence: Record<string, Array<{ id: string }>> };

const card = (win: Page, title: string) => win.locator('.node-card', { hasText: title });
const inspector = (win: Page) => win.getByTestId('node-inspector');

test('讨论与结论：讨论、我的结论、编辑与修订、失效提示、冲突、审阅统计、重开保留', async () => {
  test.setTimeout(300_000);
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-discussion-'));
  const model = await startFakeModel(60, 90);
  let app = await launch(dataDir);
  try {
    let win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await size(app, 1440, 900);

    await win.getByRole('button',{name:'书库',exact:true}).click();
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
    await expect(win.locator('[data-testid^="flow-node-"]')).toHaveCount(7);
    const runId = (await api<Array<{ id: string }>>(win, 'GET', `/v1/books/${(await api<Array<{ id: string }>>(win, 'GET', '/v1/books')).data[0]!.id}/runs`)).data[0]!.id;
    const graph = async () => (await api<Graph>(win, 'GET', `/v1/runs/${runId}/graph`)).data;
    const byTitle = async (title: string) => (await graph()).nodes.find((node) => node.title === title)!;

    // ── 1. 问判断依据：快捷按钮只预填，不发送；回复引用可跳，假引文标「未定位」 ──
    await card(win, '夜色与铁锈味切入').click();
    await expect(inspector(win)).toContainText('夜色与铁锈味切入');
    await expect(win.getByTestId('quick-ask-bar')).toBeVisible();
    await win.screenshot({ path: join(shots, 's4-00-detail.png') });
    await win.getByTestId('quick-basis').click();
    await expect(win.getByTestId('discussion-panel')).toBeVisible();
    await expect(win.getByTestId('composer-input')).toBeFocused();
    await expect(win.getByTestId('composer-input')).toHaveValue('这个判断的依据是什么？哪几句原文最能撑住它？');
    await expect(win.getByTestId('msg-user')).toHaveCount(0);
    await win.keyboard.press('Control+Enter');
    await expect(win.getByTestId('msg-user')).toHaveCount(1);
    await expect(win.getByText('正在回复…')).toBeVisible();
    await win.screenshot({ path: join(shots, 's4-01-streaming.png') });
    await expect(win.getByTestId('msg-ai')).toHaveCount(1, { timeout: 15_000 });
    const reply = win.getByTestId('msg-ai').first();
    await expect(reply.getByTestId('ref-jump-0')).toBeVisible();
    await expect(reply.locator('.msg-ref[data-located="false"]')).toContainText('未定位');
    await expect(reply.locator('.msg-ref[data-located="false"] button')).toHaveCount(0);
    await win.screenshot({ path: join(shots, 's4-02-reply.png') });

    await reply.getByTestId('ref-jump-0').click();
    await expect(win.getByTestId('return-bar')).toBeVisible();
    await expect(win.locator('.evidence-box').first()).toBeVisible();
    await win.keyboard.press('Backspace');
    await expect(win.getByTestId('discussion-panel')).toBeVisible();
    await expect(win.getByTestId('ref-jump-0')).toBeFocused();

    // ── 2. 指出证据不足并补原文：AI 回应，不覆盖原话；Esc 停止保留已输出 ──
    await win.getByTestId('quick-insufficient').click();
    await win.getByTestId('composer-input').press('End');
    await win.keyboard.type('像有人在数着什么。　　第1章 的第5段。');
    const typed = await win.getByTestId('composer-input').inputValue();
    await win.getByTestId('composer-send').click();
    await expect(win.getByTestId('msg-ai')).toHaveCount(2, { timeout: 15_000 });
    await expect(win.getByTestId('msg-user').nth(1)).toContainText('补一段原文');
    expect(await win.getByTestId('msg-user').nth(1).locator('.msg-body').innerText()).toBe(typed.trim());
    await win.getByTestId('composer-input').fill('再说说？');
    await win.getByTestId('composer-send').click();
    await expect(win.getByText('正在回复…')).toBeVisible();
    await win.waitForTimeout(250);
    await win.keyboard.press('Escape');
    await expect(win.locator('.msg[data-status="interrupted"]')).toContainText('已停止 · 未完成', { timeout: 5000 });
    await expect(win.getByRole('button', { name: '重新回复' })).toBeVisible();
    await win.screenshot({ path: join(shots, 's4-03-stopped.png') });
    // 「证据不足，我保留原判断」只改审阅为有争议，摘要不变
    const openingBefore = await byTitle('夜色与铁锈味切入');
    await win.getByRole('button', { name: '重新回复' }).click();
    await expect(win.getByTestId('keep-judgement')).toBeVisible({ timeout: 15_000 });
    await win.getByTestId('keep-judgement').click();
    await expect(win.getByTestId('disputed-note')).toBeVisible();
    const openingDisputed = await byTitle('夜色与铁锈味切入');
    expect(openingDisputed).toMatchObject({ review: 'disputed', summary: openingBefore.summary, title: openingBefore.title });

    // ── 3. 整理为我的结论：正文为空，只有只读参考；保存后与 AI 草稿视觉可分 ──
    await win.getByTestId('open-conclusion').click();
    await expect(win.getByTestId('conclusion-editor')).toBeVisible();
    await expect(win.getByTestId('conclusion-body')).toHaveValue('');
    await expect(win.getByTestId('conclusion-body')).toBeFocused();
    await expect(win.getByTestId('conclusion-editor')).toContainText('讨论');
    await expect(win.getByTestId('conclusion-editor').locator('.ai-reference')).toContainText('AI 草稿 · 只读参考');
    await win.waitForTimeout(300);
    await win.screenshot({ path: join(shots, 's4-04-conclusion-editor.png') });
    await win.getByTestId('conclusion-body').fill('开篇抓人的不是疼痛，是失控：他醒来第一件事是确认自己还能不能动。');
    await win.keyboard.press('Control+Enter');
    await expect(win.getByTestId('conclusion-editor')).toHaveCount(0);
    await win.getByTestId('inspector-tab-detail').click();
    await expect(win.getByTestId('conclusion-0')).toContainText('开篇抓人的不是疼痛');
    await expect(win.getByTestId('conclusion-0')).toContainText('主结论');
    await expect(card(win, '夜色与铁锈味切入').getByTestId('card-mine')).toBeVisible();
    expect((await byTitle('夜色与铁锈味切入')).summary).toBe(openingBefore.summary);

    // ── 4. 第二种解释：两条并存，可切主候选 ──
    await win.getByTestId('conclusion-add').click();
    await win.getByTestId('conclusion-body').fill('也可能是身份剥离：醒来先确认自己是谁。');
    await win.getByTestId('conclusion-editor').getByText('讨论中').click();
    await win.getByTestId('conclusion-save').click();
    await expect(win.locator('[data-testid^="conclusion-"][data-primary]')).toHaveCount(2);
    await win.getByTestId('conclusion-primary-1').click();
    await expect(win.getByTestId('conclusion-1')).toHaveAttribute('data-primary', 'true');
    await expect(win.getByTestId('conclusion-0')).toHaveAttribute('data-primary', 'false');
    await win.getByTestId('conclusion-section').scrollIntoViewIfNeeded();
    await win.screenshot({ path: join(shots, 's4-05-conclusions.png') });

    // ── 5. 改节点类型与摘要：生效，修订历史可看差异 ──
    await win.getByTestId('node-edit').click();
    await expect(win.getByTestId('node-editor')).toBeVisible();
    await win.getByTestId('edit-type').selectOption('expectation');
    await win.getByTestId('edit-summary').fill('醒来先发现身体不听使唤：失控在前，疼痛在后。');
    await win.screenshot({ path: join(shots, 's4-06-editor.png') });
    await win.getByTestId('edit-save').click();
    await expect(win.getByTestId('node-editor')).toHaveCount(0);
    await expect(inspector(win).locator('.inspector-summary')).toHaveText('醒来先发现身体不听使唤：失控在前，疼痛在后。');
    await expect(inspector(win).locator('.inspector-type')).toContainText('期待');
    await win.getByTestId('inspector-tab-revisions').click();
    await win.getByTestId('revision-diff-2').click();
    await expect(win.getByTestId('revision-diff')).toContainText('类型');
    await expect(win.getByTestId('revision-diff').locator('del').first()).toBeVisible();
    await win.screenshot({ path: join(shots, 's4-07-revisions.png') });
    // ── 6. 改子节点后看父节点：出现「可能过期」提示，内容未变 ──
    await card(win, '被数到的会是谁').click();
    await win.getByTestId('inspector-tab-detail').click();
    await win.getByTestId('relation-add-open').click();
    await win.getByTestId('relation-type').selectOption('contains');
    await expect(win.getByTestId('relation-add')).toContainText('下层以后改动时');
    await win.getByTestId('relation-target').selectOption({ label: '主角建立 · 醒来的他' });
    await win.getByTestId('relation-add-submit').click();
    await expect(inspector(win).locator('.relation-type[data-structural="true"]')).toHaveText('包含');
    await expect(win.getByTestId('stale-banner')).toHaveCount(0);
    const parentBefore = await byTitle('被数到的会是谁');

    const editTitle = async (from: string, to: string): Promise<void> => {
      await card(win, from).click();
      await win.getByTestId('node-edit').click();
      await win.getByTestId('edit-title').fill(to);
      await win.getByTestId('edit-save').click();
      await expect(win.getByTestId('node-editor')).toHaveCount(0);
    };
    await editTitle('醒来的他', '醒来却动不了的他');
    await card(win, '被数到的会是谁').click();
    await expect(win.getByTestId('stale-banner')).toBeVisible();
    await expect(win.getByTestId('stale-banner')).toContainText('下层 1 张卡片已变化');
    await expect(win.getByTestId('stale-banner')).toContainText('醒来却动不了的他');
    await expect(card(win, '被数到的会是谁').locator('.node-card-fold')).toBeVisible();
    expect(await byTitle('被数到的会是谁')).toMatchObject({ validity: 'potentially_stale', summary: parentBefore.summary, updatedAt: parentBefore.updatedAt });
    await win.screenshot({ path: join(shots, 's4-08-stale.png') });

    // ── 7. 确认仍有效：提示消失，正文一字未改 ──
    await win.getByTestId('stale-ack').click();
    await expect(win.getByTestId('stale-banner')).toHaveCount(0);
    expect(await byTitle('被数到的会是谁')).toMatchObject({ validity: 'fresh', summary: parentBefore.summary, title: parentBefore.title, updatedAt: parentBefore.updatedAt });

    // ── 8. 重新检查：走范围确认，显示将读章节 ──
    await editTitle('醒来却动不了的他', '醒来的他');
    await card(win, '被数到的会是谁').click();
    await win.getByTestId('stale-recheck').click();
    await expect(win.getByTestId('recheck-dialog')).toBeVisible();
    await expect(win.getByTestId('recheck-chapters')).toContainText('第1章 夜行');
    await expect(win.getByTestId('recheck-chapters')).toContainText('第2章 骨笼');
    await win.screenshot({ path: join(shots, 's4-09-recheck.png') });
    await win.getByTestId('recheck-start').click();
    await expect(win.getByTestId('recheck-banner')).toContainText('重新检查「被数到的会是谁」');
    await expect(win.getByTestId('run-recheck')).toBeVisible();
    const recheckRun = (await api<Array<{ id: string; target: { nodeId: string } | null }>>(win, 'GET', `/v1/books/${(await api<Array<{ id: string }>>(win, 'GET', '/v1/books')).data[0]!.id}/runs`)).data.find((run) => run.target)!;
    await api(win, 'POST', `/v1/runs/${recheckRun.id}/cancel`);
    await win.getByTestId('recheck-banner').getByRole('button', { name: '回到原卡片' }).click();
    await expect(inspector(win)).toContainText('被数到的会是谁');
    await expect(win.getByTestId('stale-banner')).toBeVisible();

    // ── 9. 两处同时改同一节点：后者 409，可看差异，不自动合并 ──
    await card(win, '世界规则藏在声响里').click();
    await win.getByTestId('node-edit').click();
    await win.getByTestId('edit-title').fill('规则藏在重复的声响里');
    const other = await byTitle('世界规则藏在声响里');
    expect((await api(win, 'PATCH', `/v1/nodes/${other.id}`, { title: '另一个窗口改的标题' }, { 'If-Unmodified-Since': other.updatedAt })).status).toBe(200);
    await win.getByTestId('edit-save').click();
    await expect(win.getByTestId('conflict-dialog')).toBeVisible();
    expect((await graph()).nodes.find((node) => node.id === other.id)!.title).toBe('另一个窗口改的标题');
    await win.getByTestId('conflict-diff-toggle').click();
    await expect(win.getByTestId('conflict-diff').locator('del')).toContainText(['另一个窗口改']);
    await expect(win.getByTestId('conflict-diff').locator('ins').first()).toContainText('规则藏在重复');
    await win.screenshot({ path: join(shots, 's4-10-conflict.png') });
    await win.getByTestId('conflict-overwrite').click();
    await expect(win.getByTestId('node-editor')).toHaveCount(0);
    expect((await graph()).nodes.find((node) => node.id === other.id)!.title).toBe('规则藏在重复的声响里');
    // ── 证据增删：删证据 5 秒内可撤销 ──
    // 1440×900 下这张卡在画布左下角，可能被画布控件挡住；直接派发点击，不依赖视口位置
    await card(win, '第一章末的计数未停').dispatchEvent('click');
    await win.getByTestId('inspector-tab-evidence').click();
    await expect(win.locator('[data-testid^="evidence-row-"]')).toHaveCount(1);
    await win.getByTestId('evidence-remove-0').click();
    await win.getByRole('textbox', { name: '移除理由' }).fill('和钩子无关');
    await win.getByTestId('evidence-remove-confirm-0').click();
    await expect(win.locator('[data-testid^="evidence-row-"]')).toHaveCount(0);
    await expect(win.getByTestId('toast')).toContainText('已移除证据');
    await win.screenshot({ path: join(shots, 's4-11-evidence-undo.png') });
    await win.getByTestId('toast-action').click();
    await expect(win.locator('[data-testid^="evidence-row-"]')).toHaveCount(1);
    await win.getByTestId('add-evidence-open').click();
    await win.getByTestId('add-evidence-quote').fill('这句话不在原文里');
    await win.getByTestId('add-evidence-submit').click();
    await expect(win.getByTestId('add-evidence-error')).toContainText('没有找到');
    await win.getByTestId('add-evidence-quote').fill('像有人在数着什么。　　第1章 的第11段。');
    await win.getByTestId('add-evidence-submit').click();
    await expect(win.locator('[data-testid^="evidence-row-"]')).toHaveCount(2);
    await expect(win.getByTestId('node-inspector').locator('.evidence-tag[data-origin="user"]')).toBeVisible();

    // ── 11. 标「有争议」后打开设置 · 镜头：对应角度计数增加，节点内容未变 ──
    // 画布可平移，卡片可能暂时落在小地图或缩放控件下方；直接派发点击，不依赖当前遮挡关系。
    await card(win, '想弄清骨笼的声响').dispatchEvent('click');
    await win.getByTestId('inspector-tab-detail').click();
    await win.getByTestId('review-picker').click();
    await win.getByTestId('review-option-disputed').click();
    await expect(win.getByTestId('review-picker')).toContainText('有争议');
    const desire = await byTitle('想弄清骨笼的声响');
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByTestId('settings-tab-lens').click();
    await expect(win.getByTestId('stats-desire_conflict-disputed')).toHaveText('1');
    await expect(win.getByTestId('stats-expectation-disputed')).toHaveText('1');
    await expect(win.getByTestId('stats-opening_mode-disputed')).toHaveText('0');
    expect((await byTitle('想弄清骨笼的声响')).summary).toBe(desire.summary);
    await win.screenshot({ path: join(shots, 's4-12-lens-stats.png') });
    await win.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '书库' }).click();

    // ── 布局：浅色、1024 宽、窄窗、200% 缩放下讨论面板无横向溢出 ──
    const openAnalysis = async (): Promise<void> => {
      await win.locator('[data-testid^="analyze-"]').first().click();
      await win.locator('.index-item', { hasText: '黄金三章' }).click();
      await expect(win.locator('[data-testid^="flow-node-"]')).toHaveCount(7);
      await card(win, '夜色与铁锈味切入').click();
      await win.getByTestId('inspector-tab-discuss').click();
      await expect(win.getByTestId('discussion-panel')).toBeVisible();
    };
    await openAnalysis();
    await win.getByRole('button', { name: /切换为浅色模式/ }).click();
    await win.waitForTimeout(300);
    await win.screenshot({ path: join(shots, 's4-13-discussion-light.png') });
    await size(app, 1024, 768);
    await win.waitForTimeout(400);
    await noHorizontalOverflow(win);
    await win.screenshot({ path: join(shots, 's4-14-discussion-1024.png') });
    await size(app, 1440, 900, 2);
    await win.waitForTimeout(400);
    await noHorizontalOverflow(win);
    await win.getByRole('button', { name: '打开卡片详情' }).click();
    const drawer = win.locator('.context-drawer');
    await expect(drawer.getByTestId('discussion-panel')).toBeVisible();
    await expect(drawer.getByTestId('composer-input')).toBeInViewport();
    await captureWindow(app, join(shots, 's4-15-discussion-200.png'));
    await win.keyboard.press('Escape');
    await size(app, 1440, 900, 1);
    await win.waitForTimeout(400);

    // ── 10. 重开应用：讨论、结论、修订全在 ──
    await app.close();
    app = await launch(dataDir);
    win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await size(app, 1440, 900);
    await win.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '书库' }).click();
    await openAnalysis();
    await expect(win.getByTestId('msg-user')).toHaveCount(3);
    await expect(win.locator('.msg[data-status="interrupted"]')).toHaveCount(1);
    await win.getByTestId('inspector-tab-detail').click();
    await expect(win.locator('[data-testid^="conclusion-"][data-primary]')).toHaveCount(2);
    await win.getByTestId('inspector-tab-revisions').click();
    await expect(win.locator('.revision-item:not(.revision-origin)')).toHaveCount(2);
  } finally {
    await app.close().catch(() => undefined);
    await model.close();
  }
});
