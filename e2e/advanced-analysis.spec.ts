import { expect, test } from '@playwright/test';
import type { BookOutline, RunGraphResponse } from '@inkframe/shared';
import { api, prepareAnalyzed, shots } from './helpers';

test('时代感语料、可读关系、构思版本及分段全书大纲', async () => {
  const { app, win, model, bookId, sourceId } = await prepareAnalyzed('advanced');
  try {
    const response = await api<{ runId: string }>(win, 'POST', '/v1/runs', {
      bookId, lensKey: 'atmosphere', lensVersion: 2, model: { sourceId, modelId: 'fake-model' },
      scope: { bookId, chapterFrom: 1, chapterTo: 1 },
    });
    expect(response.status).toBe(200);
    const { runId } = response.data;
    await expect.poll(async () => (await api<RunGraphResponse>(win, 'GET', `/v1/runs/${runId}/graph`)).data.edges.length).toBe(1);

    await win.getByTestId('book-tab-runs').click();
    const workspace = win.getByTestId('book-workspace');
    await expect(workspace).toContainText('涉及第 1 章');
    await win.getByTestId('book-tab-overview').click();
    await expect(workspace).toContainText('语料 · 2');
    await win.getByTestId('book-tab-terms').click();
    await workspace.getByRole('searchbox').fill('骨笼');
    await win.screenshot({ path: shots + '/m1-terms.png' });
    await workspace.getByRole('button', { name: /骨笼/ }).click();
    await expect(win.getByTestId('node-inspector')).toContainText('骨笼');
    await win.getByTestId('book-tab-terms').click();
    await expect(workspace.getByRole('searchbox')).toHaveValue('骨笼');
    await win.getByTestId('book-tab-runs').click();
    await win.getByTestId('view-tab-2').click();
    await expect(win.getByTestId('view-tab-2')).toContainText('图谱');
    await expect(win.getByTestId('view-tab-1')).toHaveCount(0);
    const edge = win.locator('.react-flow__edge').first();
    await expect(edge).toBeAttached();
    await edge.locator('.react-flow__edge-interaction').dispatchEvent('click');
    await expect(win.getByTestId('edge-detail')).toContainText('暗示');
    await expect(win.getByTestId('edge-detail')).toContainText('物件用声音写出场所');
    await win.getByTestId('view-tab-4').click();
    await win.getByRole('searchbox', { name: '搜索语料' }).fill('骨笼');
    const examples = win.getByTestId('language-examples');
    await expect(examples.getByRole('button', { name: '骨笼', exact: true })).toBeVisible();
    await expect(examples.getByRole('button', { name: '夜色', exact: true })).toHaveCount(0);
    await examples.getByRole('button', { name: /回第 1 章原文/ }).click();
    await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行');
    await win.keyboard.press('Backspace');
    await expect(examples.getByRole('searchbox')).toHaveValue('骨笼');

    await examples.getByRole('button', { name: '骨笼', exact: true }).click();
    const inspector = win.getByTestId('node-inspector');
    await expect(inspector.locator('.attr-list dt')).toHaveText(['类别', '使用语境', '写作运用']);
    await expect(inspector.getByRole('tab', { name: '练习' })).toHaveCount(0);
    await inspector.getByTestId('node-edit').click();
    await expect(inspector.locator('.attr-field > span')).toHaveText(['词语', '类别', '使用语境', '写作运用']);
    await inspector.getByRole('button', { name: '取消', exact: true }).click();
    await win.getByRole('button', { name: '引用到我的构思' }).click();
    await win.getByRole('textbox', { name: '作品名' }).fill('边城夜行');
    await win.getByRole('checkbox', { name: /黄金三章/ }).check();
    await win.getByRole('button', { name: '新建构思' }).click();
    const plan = win.getByTestId('plan-page');
    await expect(plan).toContainText('边城夜行');
    await expect(plan.locator('.node-card').first()).toContainText('待补充笔记');
    await expect(plan.locator('.node-card').first()).not.toContainText('无证据');
    await expect(plan.getByRole('combobox', { name: '构思卡片' }).locator('option')).toHaveCount(6);
    await plan.getByRole('textbox', { name: '构思笔记' }).fill('先通过环境里的声音交代此地秩序。');
    await expect(plan).toContainText('草稿已暂存本机');
    const selector = plan.getByRole('combobox', { name: '构思卡片' });
    await selector.selectOption({ index: 2 });
    await expect(plan.getByRole('textbox', { name: '构思笔记' })).toHaveValue('');
    await selector.selectOption({ index: 1 });
    await expect(plan.getByRole('textbox', { name: '构思笔记' })).toHaveValue('先通过环境里的声音交代此地秩序。');
    await plan.getByRole('button', { name: '保存卡片', exact: true }).click();
    await expect(plan).toContainText('版本 2');
    await plan.getByRole('combobox', { name: '回看版本' }).selectOption('1');
    await expect(plan.getByRole('textbox', { name: '构思笔记' })).toHaveValue('');

    const job = await api<BookOutline['progress']>(win, 'POST', `/v1/books/${bookId}/outline`, {});
    expect(job.status).toBe(200);
    await expect.poll(async () => (await api<BookOutline>(win, 'GET', `/v1/books/${bookId}/outline`)).data.progress?.state).toBe('complete');
    const outline = (await api<BookOutline>(win, 'GET', `/v1/books/${bookId}/outline`)).data;
    expect(outline.entries).toHaveLength(6);
    expect(outline.entries.every((entry) => entry.card?.runId && entry.card.role === '推动旅程')).toBe(true);
    expect(new Set(outline.entries.map((entry) => entry.card!.runId)).size).toBe(2);
    const stage = await api<{ stale: boolean; analysis: { turningPoints: Array<{ chapters: number[] }> } }>(win, 'POST', `/v1/books/${bookId}/outline/stage`, { from: 1, to: 5 });
    expect(stage.status).toBe(200);
    expect(stage.data.analysis.turningPoints[0]?.chapters).toEqual([1, 2]);
    expect(stage.data.stale).toBe(false);
  } finally {
    await app.close();
    await model.close();
  }
});
