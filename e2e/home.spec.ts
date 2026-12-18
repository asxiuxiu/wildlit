import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startFakeModel } from './fakeModel';
import { api, launch, noHorizontalOverflow, prepareAnalyzed, shots, size } from './helpers';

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
    await expect(win.getByLabel('我的作品')).toContainText('1 张待保存');
    await win.getByRole('button', { name: '作品进度' }).click();
    await expect(win.getByText('待保存的卡片 · 1')).toBeVisible();
    await win.getByLabel(/下次从这里开始/).fill('重想第一章末尾');
    await app.close();
    app = await launch(dir);
    win = await app.firstWindow();
    await expect(win.getByLabel('我的作品')).toContainText('重想第一章末尾');
    const progress = win.getByRole('button', { name: '作品进度', exact: true });
    await progress.click();
    await expect(win.getByLabel(/下次从这里开始/)).toHaveValue('重想第一章末尾');
    await win.keyboard.press('Escape');
    await expect(progress).toBeFocused();
    await win.getByRole('button', { name: '继续构思' }).click();
    await expect(win.getByLabel('构思笔记')).toHaveValue(notes);
    await win.getByRole('button', { name: /构思自查/ }).click();
    await expect(win.getByLabel('自查角度')).toHaveValue('serial');
    await expect(win.getByText('停在这里，读者最想验证什么？')).toBeVisible();
    await expect(win.getByRole('button', { name: /请 AI 选一句/ })).toBeDisabled();
    await win.getByRole('button', { name: '保存卡片', exact: true }).click();
    await expect(win.getByTestId('plan-page')).toContainText('版本 2');
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await progress.click();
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
    await win.getByRole('button', { name: '作品进度' }).click();
    await win.getByRole('button', { name: /新的期待/ }).click();
    await win.getByLabel('关系类型').selectOption('pays_off');
    await win.getByLabel('关系终点').selectOption({ index: 4 });
    await win.getByRole('button', { name: '连接', exact: true }).click();
    await expect(win.getByTestId('plan-page')).toContainText('版本 4');
    await win.getByRole('button', { name: '首页', exact: true }).click();
    await win.getByRole('button', { name: '作品进度' }).click();
    await expect(win.getByText(/已有 1 条关联了/)).toBeVisible();
  } finally { await app.close(); await model.close(); }
});

test('有对话、阅读、分析和作品时首页一屏可用，长记录可从全部记录找回', async () => {
  const { app, win, model, bookId } = await prepareAnalyzed('home-populated');
  const button = (name: string) => win.getByRole('button', { name, exact: true });
  const home = win.getByTestId('home');
  const checkFit = async () => {
    await expect.poll(() => home.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await expect.poll(() => home.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(button('继续构思')).toBeInViewport({ ratio: 1 });
  };
  try {
    const blockId = Number(await win.locator('[data-block-id]').first().getAttribute('data-block-id'));
    const position = await api(win, 'PUT', `/v1/books/${bookId}/read-position`, { chapterOrdinal: 1, blockId, offsetInBlock: 0 });
    expect(position.status).toBe(200);
    await button('积累').click();
    await win.getByLabel('写下想法', { exact: true }).fill('海上最后一艘邮船');
    await button('只记下').click();
    await expect(win.getByTestId('studio-turn')).toContainText('海上最后一艘邮船');
    await button('首页').click();
    await button('新建作品').click();
    await win.getByLabel('作品名').fill('雾港来信');
    await win.getByRole('checkbox', { name: /黄金三章/ }).check();
    await button('新建构思').click();
    await win.getByRole('combobox', { name: '构思卡片' }).selectOption({ index: 2 });
    await button('首页').click();
    await size(app, 1280, 820);
    await expect(home).toContainText('接着上次聊');
    await expect(home).not.toContainText('海上最后一艘邮船');
    await expect(home).toContainText('读到第 1 章');
    await expect(home).toContainText('已完成');
    await expect(home).toContainText('雾港来信');
    await expect(win.getByLabel('切换作品')).toHaveCount(0);
    await checkFit();
    await win.mouse.move(0, 0);
    await win.screenshot({ path: join(shots, 'home-filled.png'), animations: 'disabled' });
    await button('作品进度').click();
    await win.getByLabel(/下次从这里开始/).fill('让邮差晚到一天，看看谁最先开口。');
    await win.screenshot({ path: join(shots, 'home-progress.png'), animations: 'disabled' });
    await win.keyboard.press('Escape');
    await expect(home).toContainText('让邮差晚到一天');
    for (const title of ['码头上的陌生人', '一个很长的记录标题'.repeat(6)]) {
      await button('记一笔').click();
      await win.locator('#note-title').fill(title);
      await win.getByLabel('我的观察与想法').fill('他总在靠岸之前收起伞。');
      await button('保存记录').click();
      await expect(win.locator('#note-title')).toHaveCount(0);
    }
    await size(app, 1024, 640);
    await expect(home.getByLabel('最近使用').locator('.desk-row')).toHaveCount(4);
    await expect(home).toContainText('一个很长的记录标题');
    await button('关闭提示').click();
    await checkFit();
    await win.mouse.move(0, 0);
    await win.screenshot({ path: join(shots, 'home-compact.png'), animations: 'disabled' });
    const editor = win.getByLabel('随手写下想法');
    const draft = '海面起了雾，船还没有来。\n'.repeat(40);
    await editor.fill(draft);
    await checkFit();
    await size(app, 1280, 820);
    await expect(editor).toHaveValue(draft);
    await checkFit();
    await editor.clear();
    await size(app, 1024, 640, 2);
    await noHorizontalOverflow(win);
    await expect.poll(() => home.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await button('作品进度').click();
    await expect(win.getByLabel(/下次从这里开始/)).toHaveValue('让邮差晚到一天，看看谁最先开口。');
    await win.keyboard.press('Escape');
    await size(app, 1280, 820);
    await button('全部记录').click();
    await expect(win.getByTestId('recent-work')).toContainText('已完成');
  } finally { await app.close(); await model.close(); }
});

test('首页切换作品保留键盘焦点，备注和上次停留处按作品分开', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-home-switch-')));
  try {
    const win = await app.firstWindow();
    await size(app, 1024, 640);
    const button = (name: string) => win.getByRole('button', { name, exact: true });
    const goal = win.getByLabel(/下次从这里开始/);
    for (const title of ['雾港', '星光以北'.repeat(22)]) {
      await button('新建作品').click();
      await win.getByLabel('作品名').fill(title);
      await button('新建构思').click();
      await expect(win.getByLabel('构思笔记')).toBeVisible();
      await button('首页').click();
      await button('作品进度').click();
      await expect(goal).toHaveValue('');
      await goal.fill('接着写' + title);
      await win.keyboard.press('Escape');
    }
    const select = win.getByLabel('切换作品');
    await expect(select).toHaveAttribute('title', '星光以北'.repeat(22));
    await expect(win.getByTestId('home').evaluate(el => el.scrollWidth - el.clientWidth)).resolves.toBeLessThanOrEqual(1);
    await select.focus();
    await select.selectOption({ label: '雾港' });
    await expect(select).toBeFocused();
    await expect(win.getByLabel('我的作品')).toContainText('接着写雾港');
    await button('作品进度').click();
    await expect(goal).toHaveValue('接着写雾港');
  } finally { await app.close(); }
});
