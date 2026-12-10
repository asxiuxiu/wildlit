import { expect, test } from '@playwright/test';
import { api, prepareAnalyzed } from './helpers';

test('入口与说明：阅读器分析本章与就这段提问、三种拆法、名词说明、场景清单练习', async () => {
  test.setTimeout(90_000);
  const prepared = await prepareAnalyzed('entries');
  const { app, win, runId } = prepared;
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
    await glossary.getByRole('textbox', { name: '搜索名词' }).fill('定稿');
    await expect(glossary).toContainText('提交 / 定稿 / 重写');
    await expect(glossary).not.toContainText('额度与 token');
    await win.keyboard.press('Escape');
    await expect(glossary).toHaveCount(0);

    // 场景清单练习：增删场景、提交后硬性条件定位到缺的那一栏
    const graph = (await api<{ nodes: Array<{ id: string }> }>(win, 'GET', `/v1/runs/${runId}/graph`)).data;
    const draft = (await api<{ spec: Record<string, unknown>; artifactKinds: string[] }>(win, 'GET', `/v1/exercises/draft?sourceKind=node&sourceId=${graph.nodes[0]!.id}`)).data;
    expect(draft.artifactKinds).toContain('scene_list');
    const spec = { ...draft.spec, artifactKind: 'scene_list', constraints: { maxNodes: 3 } };
    const exerciseId = (await api<{ exerciseId: string }>(win, 'POST', '/v1/exercises', { sourceKind: 'node', sourceId: graph.nodes[0]!.id, spec })).data.exerciseId;
    await api(win, 'POST', `/v1/exercises/${exerciseId}/attempts`, {});
    await win.getByRole('button', { name: '练习', exact: true }).click();
    await win.getByTestId(`practice-row-${exerciseId}`).click();
    await win.getByTestId('scene-s1.title').fill('雨夜敲门');
    await win.getByTestId('scene-s1.goal').fill('借宿一晚');
    await win.getByTestId('scene-s1.obstacle').fill('店主不肯开门');
    await win.getByTestId('scene-s1.result').fill('被安排进柴房');
    await win.getByTestId('scene-add').click();
    await expect(win.getByTestId('scene-s2.title')).toBeFocused();
    await win.getByTestId('scene-s2.title').fill('柴房里的脚印');
    await win.getByTestId('scene-s2.goal').fill('弄清谁来过');
    await win.getByTestId('attempt-submit').click();
    const hard = win.getByTestId('feedback-hard');
    await expect(hard).toContainText('场景 2 缺阻碍、结果');
    await expect(hard).toContainText('场景数 ≤ 3');
    await hard.getByTestId('feedback-locate').first().click();
    await expect(win.getByTestId('scene-s2.obstacle')).toBeFocused();
  } finally {
    await app.close().catch(() => undefined);
    await prepared.model.close();
  }
});
