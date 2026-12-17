import { expect, test } from '@playwright/test';
import { api, prepareAnalyzed } from './helpers';

test('入口与说明：阅读器分析本章与就这段提问、三种拆法、名词说明、移除旧入口', async () => {
  test.setTimeout(90_000);
  const prepared = await prepareAnalyzed('entries');
  const { app, win } = prepared;
  try {
    // 阅读器「分析本章」：预选本章，三种拆法都在，自由提问要先写问题
    await win.getByTestId('reader-analyze-chapter').click();
    const dialog = win.getByTestId('start-run-dialog');
    await expect(dialog).toBeVisible();
    await expect(win.getByTestId('start-run-reason')).toContainText('从阅读第 1 章发起');
    await expect(win.getByTestId('lens-golden3')).toHaveAttribute('data-checked', 'true');
    await expect(win.getByTestId('lens-scenes')).toBeVisible();
    await win.getByTestId('lens-ask').click();
    await expect(win.getByTestId('start-run')).toBeDisabled();
    await win.getByRole('button', { name: '这段日常为什么不显得水？' }).click();
    await expect(win.getByTestId('ask-question')).toHaveValue('这段日常为什么不显得水？');
    await expect(win.getByTestId('start-run')).toBeEnabled();
    await win.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // 选中一段原文 →「就这段提问」→ 对话框预选自由提问并带上原文；开始后索引里显示问题
    await win.getByRole('button', { name: '回到阅读' }).click();
    await expect(win.getByTestId('chapter-title')).toBeVisible();
    await win.evaluate(() => {
      const paragraph = document.querySelector('[data-block-id]')!;
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.querySelector('[data-testid="reader-scroll"]')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await win.getByTestId('selection-ask').click();
    await expect(win.getByTestId('lens-ask')).toHaveAttribute('data-checked', 'true');
    await expect(win.getByTestId('ask-question')).toHaveValue(/^「.+」这里为什么这样写？$/);
    await win.getByTestId('start-run').click();
    await expect(win.getByTestId('run-question')).toContainText('问 · 「');
    const runs = (await api<Array<{ id: string; question: string | null }>>(win, 'GET', `/v1/books/${prepared.bookId}/runs`)).data;
    const asked = runs.find((run) => run.question)!;
    expect(asked.question).toMatch(/这里为什么这样写/);
    await api(win, 'POST', `/v1/runs/${asked.id}/cancel`);

    // 名词说明：F1 打开、搜索、Esc 关闭
    await win.keyboard.press('F1');
    const glossary = win.getByTestId('glossary');
    await expect(glossary).toContainText('拆法');
    await glossary.getByRole('textbox', { name: '搜索名词' }).fill('个人积累');
    await expect(glossary).toContainText('个人积累');
    await expect(glossary).not.toContainText('额度与 token');
    await win.keyboard.press('Escape');
    await expect(glossary).toHaveCount(0);

    await expect(win.getByRole('button', { name: '练习', exact: true })).toHaveCount(0);
  } finally {
    await app.close().catch(() => undefined);
    await prepared.model.close();
  }
});
