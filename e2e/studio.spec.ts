import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, expect } from '@playwright/test';
import type { Topic } from '@inkframe/shared';
import { api, launch, noHorizontalOverflow, open, prepareAnalyzed, shots, size } from './helpers';

test('没有模型时跨重启找回半句话，离线留下第一条构思',async () => {
  mkdirSync(shots,{ recursive:true });
  const dir = mkdtempSync(join(tmpdir(),'inkframe-draft-'));
  let app = await launch(dir);
  try {
    let win = await open(app);
    const nav = () => win.getByRole('button',{ name:'构思',exact:true });
    await nav().click();
    await win.getByLabel('写下想法').fill('雪地里有个人等了三十年');
    await expect(win.getByText(/本机草稿/)).toBeVisible();
    await app.close();
    app = await launch(dir);
    win = await open(app);
    await nav().click();
    await expect(win.getByLabel('写下想法')).toHaveValue('雪地里有个人等了三十年');
    await expect(win.getByRole('button',{ name:'发送',exact:true })).toBeDisabled();
    await win.getByRole('button',{ name:'只记下' }).click();
    await expect(win.getByTestId('studio-turn')).toContainText('雪地里有个人等了三十年');
    await expect(win.getByTestId('studio-board').locator('.node-card').first()).toBeVisible();
    await win.screenshot({ path:join(shots,'studio-offline.png'),scale:'css' });
    await size(app,1100,760,2);
    await win.getByRole('button',{ name:/画布 ·/ }).click();
    await win.getByLabel('画布视图').selectOption('list');
    await win.getByRole('button',{ name:'定下来',exact:true }).focus();
    await win.keyboard.press('Enter');
    await win.getByRole('button',{ name:'确认定下来' }).click();
    await expect(win.getByTestId('studio-board')).toContainText('已定');
    await noHorizontalOverflow(win);
    await win.screenshot({ path:join(shots,'studio-zoom.png'),scale:'css' });
  } finally { await app.close(); }
});

test('积累随口聊，暂停整理，回原话，带入构思，保留两个分支',async () => {
  const { app,win,model } = await prepareAnalyzed('studio');
  const button = (name:string) => win.getByRole('button',{ name,exact:true });
  const input = win.getByLabel('写下想法');
  const board = win.getByTestId('studio-board');
  try {
    await button('积累').click();
    await win.screenshot({ path:join(shots,'studio-start.png'),scale:'css' });
    await input.fill('手机一直响，他看了一眼，把它扣过去。');
    await button('发送').click();
    await expect(board).toContainText('他想得到什么？');
    await expect(board).toContainText('同一个动作允许不同动机');
    await input.fill('先别分析了，陪我聊聊。');
    await win.getByRole('button',{ name:/本轮范围/ }).click();
    await expect(win.getByRole('dialog')).toContainText('你还记得他先看了一眼');
    await button('回到输入').click();
    await button('发送').click();
    await expect(win.getByTestId('studio-turn').last()).toContainText('好，先陪你坐一会儿。');
    await expect(button('只聊聊 · 恢复整理')).toBeVisible();
    await win.getByRole('button',{ name:/回到第 1 轮原话/ }).click();
    await expect(win.getByTestId('studio-turn').first()).toBeFocused();
    await win.screenshot({ path:join(shots,'studio-talk.png'),scale:'css' });
    await board.getByRole('button',{ name:/手机一直响/ }).first().click();
    await button('留下').click();
    await button('带入构思').click();
    await button('带上这条摘录').click();
    await input.fill('我有两种解释，他在等一个约定，也可能只是害怕回去。');
    await button('发送').click();
    await expect(board).toContainText('他害怕回去');
    await win.getByLabel('画布视图').selectOption('compare');
    await expect(board).toContainText('他在等一个约定');
    await expect(board).toContainText('他害怕回去');
    await win.screenshot({ path:join(shots,'studio-branches.png'),scale:'css' });
    await win.getByLabel('讨论范围').selectOption('约定');
    await input.fill('仅甲分支的草稿');
    await win.getByLabel('讨论范围').selectOption('逃避');
    await expect(input).toHaveValue('');
    await win.getByLabel('讨论范围').selectOption('约定');
    await expect(input).toHaveValue('仅甲分支的草稿');
    const data = (await api<Topic[]>(win,'GET','/v1/topics')).data;
    expect(data).toHaveLength(2);
    expect(data.find(t => t.purpose === 'plan')?.ideas.every(i => i.state !== 'decided')).toBe(true);
  } finally { await app.close(); await model.close(); }
});

test('选区进入积累，画布来源回到原文并返回原分支，重启恢复现场', async () => {
  const prepared = await prepareAnalyzed('studio-roundtrip');
  let { app, win } = prepared;
  const { model } = prepared;
  const button = (name: string) => win.getByRole('button', { name, exact: true });
  try {
    const before = (await api<{ chapterOrdinal: number; blockId: number }>(win, 'GET', `/v1/books/${prepared.bookId}/read-position`)).data;
    await win.evaluate(() => {
      const p = [...document.querySelectorAll('[data-block-id]')].find(item => item.textContent?.includes('第1章 的第3段'))!;
      const range = document.createRange();
      range.selectNodeContents(p);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await button('摘录').click();
    await button('带着摘录聊聊').click();
    await expect(win.getByTestId('studio')).toBeVisible();
    await expect(win.getByRole('button', { name: /第1章 夜行/ }).first()).toBeVisible();
    const input = win.getByLabel('写下想法');
    await input.fill('这一段为什么用声音写场所？');
    await button('发送').click();
    const board = win.getByTestId('studio-board');
    await board.locator('.studio-entry').filter({ hasText: '第1章' }).click();
    await win.getByLabel('画布视图').selectOption('list');
    await board.getByRole('button', { name: '查看来源', exact: true }).click();
    await expect(win.getByTestId('chapter-title')).toContainText('第1章');
    const during = (await api<{ chapterOrdinal: number; blockId: number }>(win, 'GET', `/v1/books/${prepared.bookId}/read-position`)).data;
    expect(during).toEqual(before);
    await win.getByRole('button', { name: /返回讨论/ }).click();
    await expect(win.getByTestId('studio-board')).toBeVisible();
    await expect(win.getByLabel('画布视图')).toHaveValue('list');
    await expect(win.getByTestId('studio-board').locator('.studio-entry[aria-current=true]')).toContainText('第1章');
    await win.screenshot({ path: join(shots, 'studio-return.png'), scale: 'css' });
    await app.close();
    app = await launch(prepared.dataDir);
    win = await open(app);
    await win.getByRole('button', { name: /接着上次聊/ }).click();
    await expect(win.getByLabel('写下想法')).toBeVisible();
    await expect(win.getByLabel('画布视图')).toHaveValue('list');
    await expect(win.getByTestId('studio-board').locator('.studio-entry[aria-current=true]')).toContainText('第1章');
  } finally { await app.close(); await model.close(); }
});
