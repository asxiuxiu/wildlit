import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startFakeModel } from './fakeModel';
import { api, launch, size } from './helpers';

test('首页分开保存积累和构思草稿，进入话题后再决定是否发送', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-home-draft-')));
  try {
    const win = await app.firstWindow();
    const editor = win.getByLabel('随手写下想法');
    const input = win.getByLabel('写下想法', { exact: true });
    const requests: string[] = [];
    win.on('request', request => {
      if (request.method() === 'POST' && /\/v1\/topics(?:$|\/)/.test(request.url())) requests.push(request.url());
    });
    await editor.fill('江水漫到台阶');
    await editor.press('Shift+Enter');
    await editor.pressSequentially('1');
    await editor.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await win.getByRole('button', { name: /故事构思/ }).click();
    await expect(editor).toHaveValue('');
    await editor.fill('在山里遇见故人');
    await win.getByRole('button', { name: /随手积累/ }).click();
    await expect(editor).toHaveValue('江水漫到台阶\n1');
    await editor.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('江水漫到台阶\n1');
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await expect(editor).toHaveValue('');
    await editor.focus();
    await expect(editor).toHaveValue('江水漫到台阶\n1');
    await win.getByRole('button', { name: /故事构思/ }).click();
    await win.getByRole('button', { name: '进入构思', exact: true }).click();
    await expect(input).toHaveValue('在山里遇见故人');
    expect(requests).toEqual([]);
    await expect(win.getByTestId('studio-turn')).toHaveCount(0);
  } finally { await app.close(); }
});

test('创作首页跨会话找回章纲草稿、下次目标，本地自查不需要模型', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-home-'));
  const notes = '他明知道灯油只够三天。为什么还要瞒下去？';
  let app = await launch(dir);
  try {
    let win = await app.firstWindow();
    await size(app, 1024, 640);
    await win.getByRole('button', { name: '新建作品' }).click();
    await win.getByLabel('作品名').fill('雾港');
    await win.getByRole('checkbox', { name: /黄金三章/ }).check();
    await win.getByRole('button', { name: '新建构思' }).click();
    await win.getByRole('combobox', { name: '构思卡片' }).selectOption({ index: 2 });
    await win.getByLabel('构思笔记').fill(notes);
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await expect(win.getByText('待保存的卡片 · 1')).toBeVisible();
    await win.getByLabel(/下次从这里开始/).fill('重想第一章末尾');
    await app.close();
    app = await launch(dir);
    win = await app.firstWindow();
    await expect(win.getByLabel(/下次从这里开始/)).toHaveValue('重想第一章末尾');
    await win.getByRole('button', { name: '继续构思' }).click();
    await expect(win.getByLabel('构思笔记')).toHaveValue(notes);
    await win.getByRole('button', { name: /构思自查/ }).click();
    await expect(win.getByLabel('自查角度')).toHaveValue('serial');
    await expect(win.getByText('停在这里，读者最想验证什么？')).toBeVisible();
    await expect(win.getByRole('button', { name: /请 AI 选一句/ })).toBeDisabled();
    await win.getByRole('button', { name: '保存卡片', exact: true }).click();
    await expect(win.getByTestId('plan-page')).toContainText('版本 2');
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await expect(win.getByText(/待保存的卡片/)).toHaveCount(0);
    await expect(win.getByText('第 1 章 · 已写笔记')).toBeVisible();
  } finally { await app.close(); }
});

test('自查只发当前笔记，取消不请求，选题不写回，关联兑现后首页收起伏笔', async () => {
  const model = await startFakeModel(5, 5);
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-check-')));
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('home')).toBeVisible();
    const source = await api<{ id: string }>(win, 'POST', '/v1/sources', { name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, apiKey: 'test-key', models: [{ id: 'fake-model', displayName: 'Fake', contextWindow: null }] });
    await api(win, 'PUT', '/v1/settings/default-model', { sourceId: source.data.id, modelId: 'fake-model' });
    let checks = 0;
    win.on('request', req => { if (req.url().endsWith('/advice') && req.method() === 'POST') checks++; });
    await win.getByRole('button', { name: '新建作品' }).click();
    await win.getByLabel('作品名').fill('私密书名');
    await win.getByRole('checkbox', { name: /黄金三章/ }).check();
    await win.getByRole('button', { name: '新建构思' }).click();
    await win.getByRole('button', { name: '记录伏笔' }).click();
    const notes = '灯芯熄灭了。谁在敲门？';
    await win.getByLabel('构思笔记').fill(notes);
    await win.getByRole('button', { name: '保存卡片', exact: true }).click();
    await expect(win.getByTestId('plan-page')).toContainText('版本 3');
    await win.getByRole('button', { name: /构思自查/ }).click();
    const ask = win.getByRole('button', { name: /请 AI 选一句/ });
    await ask.click();
    await expect(win.locator('.check-preview')).toHaveText(notes);
    await win.getByRole('button', { name: '继续自己想' }).click();
    expect(checks).toBe(0);
    await ask.click();
    await win.getByRole('button', { name: '确认发送' }).click();
    await expect(win.locator('.plan-advice blockquote')).toHaveText('谁在敲门？');
    expect(checks).toBe(1);
    await expect(win.getByLabel('构思笔记')).toHaveValue(notes);
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await win.getByRole('button', { name: /新的期待/ }).click();
    await win.getByLabel('关系类型').selectOption('pays_off');
    await win.getByLabel('关系终点').selectOption({ index: 4 });
    await win.getByRole('button', { name: '连接', exact: true }).click();
    await expect(win.getByTestId('plan-page')).toContainText('版本 4');
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await expect(win.getByText(/已有 1 条关联了/)).toBeVisible();
  } finally { await app.close(); await model.close(); }
});
