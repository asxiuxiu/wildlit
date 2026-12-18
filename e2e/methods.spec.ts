import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { api, noHorizontalOverflow, prepareAnalyzed, shots, size } from './helpers';

test('方法：从结论保存方法、缺项拒绝、AI 建议只进草稿区、采纳时表单为空、从方法发起分析', async () => {
  test.setTimeout(120_000);
  const prepared = await prepareAnalyzed('methods');
  const { app, win } = prepared;
  try {
    // 准备：在「被数到的会是谁」上写一条结论（界面由 discussion.spec.ts 覆盖）
    const graph = (await api<{ nodes: Array<{ id: string; title: string }> }>(win, 'GET', `/v1/runs/${prepared.runId}/graph`)).data;
    const node = graph.nodes.find((item) => item.title === '被数到的会是谁')!;
    const thread = (await api<{ id: string }>(win, 'POST', '/v1/threads', { targetKind: 'node', targetId: node.id })).data;
    await api(win, 'POST', `/v1/threads/${thread.id}/conclusions`, { bodyMd: '持续的计数让读者一直等它停下', appliesWhen: '开篇要快速建立悬念', notWhen: '计数和主线无关', review: 'confirmed' });

    await win.getByTestId('reader-analyze').click();
    await win.locator('.node-card', { hasText: '被数到的会是谁' }).dispatchEvent('click');
    await win.getByTestId('conclusion-method-0').click();

    // 验收 2：初值来自你自己的结论；缺名称、我的解释、不适用条件时拒绝并指出
    const editor = win.getByTestId('method-editor');
    await expect(win.getByTestId('method-claim')).toHaveValue('持续的计数让读者一直等它停下');
    await expect(win.getByTestId('method-source-label')).toContainText('我的结论');
    await win.getByTestId('method-notWhen').fill('');
    await win.getByTestId('method-save').click();
    await expect(win.getByTestId('method-error')).toHaveText('还缺：名称、不适用条件、我的解释');
    await expect(editor.locator('.method-field[data-missing="true"]')).toHaveCount(3);
    expect((await api<unknown[]>(win, 'GET', '/v1/methods')).data).toHaveLength(0);

    // 验收 3：让 AI 建议——只出现在右侧草稿区，标「未保存」，表单不被填入
    await win.getByTestId('method-suggest').click();
    await expect(win.getByTestId('suggestion-panel').getByTestId('method-draft')).toContainText('计数期待');
    await expect(win.getByTestId('suggestion-panel')).toContainText('AI 建议 · 未保存');
    await expect(win.getByTestId('method-name')).toHaveValue('');
    expect((await api<unknown[]>(win, 'GET', '/v1/methods')).data).toHaveLength(0);

    // 验收 1：补齐后保存，进方法库并带来源链
    await win.getByTestId('method-name').fill('计数期待');
    await win.getByTestId('method-notWhen').fill('计数和主线无关，只是氛围');
    await win.getByTestId('method-explanation').fill('读者会把一个没停下的声响当成承诺');
    await win.keyboard.press('Control+Enter');
    const detail = win.getByTestId('method-detail');
    await expect(detail).toContainText('计数期待');
    await expect(win.getByTestId('method-cases')).toContainText('被数到的会是谁');
    await expect(win.getByTestId('method-cases')).toContainText('结论');
    await win.screenshot({ path: join(shots, 's7-01-detail.png') });

    // 草稿区与已保存区分开；采纳并编辑时表单为空（不预填）
    await win.getByRole('button', { name: '积累', exact: true }).click();
    await win.getByRole('button', { name: '记录与方法', exact: true }).click();
    await win.getByRole('button', { name: '方法', exact: true }).click();
    await expect(win.getByTestId('method-list')).toContainText('我的方法 · 1');
    await win.getByTestId('method-search').fill('未收录的写法');
    await expect(win.getByText('没有符合筛选的方法')).toBeVisible();
    await win.getByRole('button', { name: '清空筛选' }).click();
    await expect(win.getByTestId('method-search')).toHaveValue('');
    await expect(win.getByRole('heading', { name: '方法', exact: true })).toBeFocused();
    await expect(win.getByTestId('method-list')).toContainText('我的方法 · 1');
    await expect(win.getByTestId('drafts-panel').getByTestId('method-draft')).toContainText('计数期待');
    await win.getByTestId('drafts-panel').getByTestId('draft-adopt').click();
    await expect(win.getByTestId('method-claim')).toHaveValue('');
    await expect(win.getByTestId('method-name')).toHaveValue('');
    await expect(win.getByTestId('suggestion-panel').getByTestId('method-draft')).toContainText('计数期待');
    await win.getByRole('button', { name: '取消' }).click();
    await size(app, 1024, 768);
    await noHorizontalOverflow(win);
    await size(app, 1440, 900);

    // 历史方法仍可访问，不能再生成练习。
    await win.getByRole('button', { name: '积累', exact: true }).click();
    await win.getByRole('button', { name: '记录与方法', exact: true }).click();
    await win.getByRole('button', { name: '方法', exact: true }).click();
    await win.locator('.method-card', { hasText: '计数期待' }).click();
    await expect(win.getByTestId('method-practice')).toHaveCount(0);

    // 从方法发起分析：预选镜头与章节，仍走完整确认
    await win.getByTestId('method-analyze').click();
    await win.getByRole('menuitem').first().click();
    await expect(win.getByTestId('start-run-reason')).toContainText('从方法「计数期待」发起');
    await expect(win.getByRole('spinbutton', { name: '起始章' })).toHaveValue('2');
    await win.getByTestId('start-run-dialog').getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('start-run-dialog')).toHaveCount(0);
  } finally {
    await app.close().catch(() => undefined);
    await prepared.model.close();
  }
});

test('空方法库能清除书籍筛选并返回书库', async () => {
  const { app, win, model } = await prepareAnalyzed('methods-empty');
  const button = (name: string) => win.getByRole('button', { name, exact: true });
  try {
    await size(app, 1280, 820);
    await button('积累').click();
    await button('记录与方法').click();
    await button('方法').click();
    await expect(win.getByText('还没有方法', { exact: true })).toBeVisible();
    const byBook = win.getByRole('radiogroup', { name: '按书筛选' });
    await byBook.getByRole('button').last().click();
    await expect(win.getByText('没有符合筛选的方法')).toBeVisible();
    await win.mouse.move(0, 0);
    await win.screenshot({ path: join(shots, 'methods-empty.png'), animations: 'disabled' });
    await button('清空筛选').click();
    await expect(button('全部书')).toHaveAttribute('aria-pressed', 'true');
    await button('去书库').click();
    await expect(win.getByTestId('import-book')).toBeVisible();
  } finally { await app.close(); await model.close(); }
});
