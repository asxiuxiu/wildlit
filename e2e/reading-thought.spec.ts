import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Topic } from '@inkframe/shared';
import { api, captureWindow, launch, noHorizontalOverflow, open, shots, size } from './helpers';

test('阅读时只记下自己的念头，原文单独保留，取消与失败不丢现场', async () => {
  mkdirSync(shots, { recursive: true });
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-reading-thought-')));
  try {
    const win = await open(app);
    const button = (name: string) => win.getByRole('button', { name, exact: true });
    const topics = async () => (await api<Topic[]>(win, 'GET', '/v1/topics')).data;
    const requests: string[] = [];
    win.on('request', req => {
      if (req.url().endsWith('/model')) requests.push(req.url());
    });
    await win.getByRole('button',{name:'书库',exact:true}).click();
    await win.getByTestId('import-book').click();
    await win.getByTestId('choose-file').click();
    await expect(win.getByText('识别章节')).toBeVisible({ timeout: 60_000 });
    await win.getByTestId('wizard-next').click();
    await win.getByTestId('wizard-confirm').click();
    await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行', { timeout: 60_000 });
    await size(app, 1100, 820, 1.5);

    const reader = win.getByTestId('reader-scroll');
    const paragraph = reader.locator('[data-block-id]').filter({ hasText: '骨笼的轻响' }).first();
    const select = (ambiguous: boolean) => paragraph.evaluate((element, ambiguous) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      if (ambiguous) {
        const offset = element.textContent!.indexOf('骨笼');
        range.setStart(element.firstChild!, offset);
        range.setEnd(element.firstChild!, offset + 2);
      }
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return selection.toString().trim();
    }, ambiguous);
    const dialog = win.getByRole('dialog', { name: '记个念头' });
    await select(true);
    await button('记个念头').click();
    await expect(dialog.getByRole('alert')).toContainText('未能唯一定位');
    await expect(button('只记下')).toHaveCount(0);
    await button('重选原文').click();
    await expect(button('记个念头')).toBeFocused();
    expect(await win.evaluate(() => window.getSelection()?.toString())).toBe('骨笼');

    const quote = await select(false);
    const position = await reader.evaluate(el => el.scrollTop);
    await button('记个念头').click();
    const field = dialog.getByLabel('我的念头');
    await expect(field).toBeFocused();
    await expect(dialog.locator('.source-piece p')).toHaveText(quote);
    await expect(button('只记下')).toBeDisabled();
    await win.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await win.evaluate(() => window.getSelection()?.toString().trim())).toBe(quote);
    expect(await topics()).toHaveLength(0);

    await button('记个念头').click();
    const message = '我仿佛看见一条挂满风铃的长廊。';
    await field.fill(message);
    await win.keyboard.press('Escape');
    await expect(button('继续写')).toBeFocused();
    await win.keyboard.press('Enter');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(message);
    await noHorizontalOverflow(win);
    await captureWindow(app, join(shots, 'reading-thought.png'));
    await win.route('**/v1/topics', route => route.fulfill({
      status: 503, json: { error: { code: 'MOCK', message: '模拟临时不可用' } },
    }), { times: 1 });
    await button('只记下').click();
    await expect(dialog.getByRole('alert')).toContainText('模拟临时不可用');
    await expect(field).toHaveValue(message);
    await button('重试保存').click();
    await expect(dialog).toHaveCount(0);
    await expect(reader).toBeFocused();
    expect(await reader.evaluate(el => el.scrollTop)).toBe(position);
    await win.getByTestId('toast-action').click();
    const turn = win.getByTestId('studio-turn');
    await expect(turn.locator('[data-speaker="author"]')).toHaveText(message);
    await turn.locator('summary').click();
    await expect(turn.locator('blockquote')).toHaveText(quote);
    const saved = await topics();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ purpose: 'collect', turns: [{ chat: false, organize: false, message,
      sources: [{ kind: 'passage', chapter: 1, excerpt: quote }] }] });
    expect(saved[0]?.ideas).toMatchObject([
      { origin:'source', kind:'reference', body:quote }, { origin:'author', kind:'quote', body:message },
    ]);
    const draft = win.getByLabel('写下想法',{ exact:true });
    await draft.fill('我想聊聊当时的感觉。');
    await button('带上原文和念头').click();
    await expect(draft).toHaveValue('我想聊聊当时的感觉。\n' + message);
    await expect(draft).toBeFocused();
    await expect(win.getByRole('button',{ name:/移除摘录/ })).toBeVisible();
    await expect(button('带上原文和念头')).toBeDisabled();
    expect(requests).toHaveLength(0);
  } finally { await app.close(); }
});
