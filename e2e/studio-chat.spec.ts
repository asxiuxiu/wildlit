import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { noHorizontalOverflow, prepareAnalyzed, shots, size } from './helpers';

test('对话中保留下一句草稿，重试后可复制、接话，长消息可回到底部', async () => {
  const { app, win, model } = await prepareAnalyzed('studio-composer');
  const button = (name: string) => win.getByRole('button', { name, exact: true });
  const input = win.getByLabel('写下想法');
  const turns = win.getByTestId('studio-turn');
  let fail!: () => void;
  const pending = new Promise<void>(resolve => { fail = resolve; });
  try {
    await button('新对话').click();
    await expect(input).toBeFocused();
    await expect(button('切换对话模型')).toContainText('fake-model');
    await win.route('**/v1/topics/*/model', async route => {
      await pending;
      await route.abort();
    }, { times: 1 });
    await input.fill('手机一直响，他看了一眼，把它扣过去。');
    await input.press('Enter');
    await expect(turns).toHaveCount(1);
    await expect(button('停止')).toBeVisible();
    await input.fill('这时窗外响起一声汽笛。');
    await button('新对话').click();
    await expect(input).toHaveValue('');
    await expect(button('停止')).toHaveCount(0);
    await input.fill('留给另一个话题的草稿。');
    await expect(button('发送')).toBeEnabled();
    await win.locator('.rail-line').filter({ hasText:'手机一直响' }).click();
    await expect(button('停止')).toBeVisible();
    await expect(input).toHaveValue('这时窗外响起一声汽笛。');
    fail();
    await button('重试回复').click();
    await expect(button('复制回复')).toBeVisible();
    await expect(input).toHaveValue('这时窗外响起一声汽笛。');
    await expect(turns).toHaveCount(1);
    // 拦截写入，避免测试覆盖系统剪贴板。
    await win.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (text: string) => { document.body.dataset.copied = text; },
      } });
    });
    await button('复制回复').click();
    await expect(button('已复制')).toBeVisible();
    expect(await win.evaluate(() => document.body.dataset.copied)).toBe(await turns.locator('.studio-answer > p').textContent());
    const selectReply = () => turns.locator('.studio-answer > p').evaluate(el => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 0);
      range.setEnd(el.firstChild!, 4);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await selectReply();
    const excerpt = win.getByRole('group', { name: '所选原句' });
    await expect(excerpt).toBeVisible();
    await win.screenshot({ path: join(shots,'studio-excerpt.png'),scale:'css' });
    await excerpt.getByRole('button',{ name:'留一句' }).click();
    await expect(win.getByLabel('留下的原句')).toHaveValue('你还记得');
    await win.keyboard.press('Escape');
    await selectReply();
    await excerpt.getByRole('button', { name: '追问' }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('「你还记得」\n这时窗外响起一声汽笛。');
    await expect(button('移除回复引用')).toContainText('接着第 1 轮回复');
    await expect(turns).toHaveCount(1);
    await button('移除回复引用').click();
    await input.fill('');
    await button('回复').click();
    await expect(input).toBeFocused();
    await expect(button('移除回复引用')).toContainText('接着第 1 轮回复');
    const height = await input.evaluate(el => el.clientHeight);
    await input.fill('这时窗外响起一声汽笛。\n'.repeat(40));
    await expect.poll(() => input.evaluate(el => el.clientHeight)).toBeGreaterThan(height);
    await input.press('Enter');
    await expect(turns).toHaveCount(2);
    await expect(turns.last().locator('.studio-answer')).toBeVisible();
    await size(app, 1100, 760, 2);
    const log = win.getByRole('log', { name: '对话记录' });
    await expect.poll(() => win.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(560);
    await expect.poll(() => log.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(300);
    // 缩放触发 ResizeObserver 恢复上一轮滚动位置。等布局完成再检查键盘浏览。
    await log.focus();
    await expect(log).toBeFocused();
    await log.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await win.keyboard.press('Home');
    await expect.poll(() => log.evaluate(el => el.scrollTop)).toBeLessThan(1);
    await expect(button('回到最新消息')).toBeInViewport();
    await expect(input).toBeInViewport();
    await button('回到最新消息').press('Enter');
    await expect.poll(() => log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
    // Electron 缩放后，按同一 CSS 坐标系核对完整回复是否出现在消息区内。
    await expect.poll(() => log.evaluate(el => {
      const viewport = el.getBoundingClientRect();
      const reply = el.querySelector('.studio-turn:last-child .studio-answer > p')!.getBoundingClientRect();
      return Math.min(reply.top - viewport.top, viewport.bottom - reply.bottom, window.innerHeight - viewport.bottom);
    })).toBeGreaterThanOrEqual(0);
    await noHorizontalOverflow(win);
    const view = await app.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toPNG().toString('base64'));
    writeFileSync(join(shots,'studio-chat-zoom.png'), Buffer.from(view,'base64'));
    await size(app, 1100, 760);
    await expect(turns.last().locator('.studio-answer > p')).toBeInViewport();
    await win.screenshot({ path:join(shots,'studio-chat-long.png'),scale:'css' });
    await button('新对话').click();
    await expect(input).toHaveValue('留给另一个话题的草稿。');
  } finally {
    fail();
    await app.close();
    await model.close();
  }
});
