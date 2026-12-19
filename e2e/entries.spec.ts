import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { RunGraphResponse } from '@inkframe/shared';
import { api, captureWindow, noHorizontalOverflow, prepareAnalyzed, shots, size } from './helpers';

test('入口与说明：章节拆书与自由提问、选段与问题分开确认、名词说明', async () => {
  test.setTimeout(90_000);
  const prepared = await prepareAnalyzed('entries');
  const { app, win } = prepared;
  try {
    // 阅读器「分析本章」可切换到自由提问，保留手动输入和拆法选择。
    await win.getByTestId('reader-analyze-chapter').click();
    const dialog = win.getByTestId('start-run-dialog');
    await expect(dialog).toBeVisible();
    await expect(win.getByTestId('start-run-reason')).toContainText('从阅读第 1 章发起');
    await expect(win.getByTestId('lens-golden3')).toHaveAttribute('data-checked', 'true');
    await expect(win.getByTestId('lens-scenes')).toBeVisible();
    await win.getByTestId('lens-ask').click();
    await expect(win.getByTestId('start-run')).toBeDisabled();
    await win.getByRole('button', { name: '事情的起因是什么？' }).click();
    const question = win.getByTestId('ask-question');
    await expect(question).toHaveValue('事情的起因是什么？');
    await dialog.getByRole('button', { name: '按拆法分析' }).click();
    await expect(win.getByTestId('lens-golden3')).toHaveAttribute('data-checked', 'true');
    await win.getByTestId('lens-ask').click();
    await expect(question).toHaveValue('事情的起因是什么？');
    await expect(win.getByTestId('start-run')).toBeEnabled();
    await win.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // 一个字也能问，取消后仍在原书原位置，可直接重开。
    await win.getByRole('button', { name: '回到阅读' }).click();
    await expect(win.getByTestId('chapter-title')).toBeVisible();
    const paragraph = win.locator('[data-block-id]').filter({ hasText: '骨笼的轻响' }).first();
    const selectPassage = (single: boolean) => paragraph.evaluate((element, single) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      if (single) {
        const offset = element.textContent!.indexOf('笼');
        range.setStart(element.firstChild!, offset);
        range.setEnd(element.firstChild!, offset + 1);
      }
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.querySelector('[data-testid="reader-scroll"]')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return selection.toString().trim();
    }, single);
    await selectPassage(true);
    await win.getByTestId('selection-ask').click();
    await expect(dialog.getByTestId('ask-passage')).toHaveText('笼');
    await expect(question).toBeFocused();
    await expect(question).toHaveValue('');
    await expect(win.getByTestId('start-run')).toBeDisabled();
    await expect(dialog.getByTestId('lens-golden3')).toHaveCount(0);
    await win.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(win.getByTestId('chapter-title')).toBeVisible();
    expect(await win.evaluate(() => window.getSelection()?.toString())).toBe('笼');

    // 长选段不再截到 40 字。改写问题、范围校验和发送失败都应保留原文。
    await win.getByTestId('reader-scroll').click({ position: { x: 10, y: 10 } });
    const quote = await selectPassage(false);
    expect(quote.length).toBeGreaterThan(40);
    await win.getByTestId('selection-ask').click();
    await expect(dialog.getByTestId('ask-passage')).toHaveText(quote);
    await dialog.getByRole('button', { name: '这里是什么意思？' }).click();
    await expect(question).toHaveValue('这里是什么意思？');
    const text = '骨笼是什么意思？';
    await question.fill(text);
    const options = dialog.getByText('调整范围与详略', { exact: false });
    await options.click();
    await dialog.getByLabel('结束章').fill('2');
    await dialog.getByLabel('起始章').fill('2');
    await expect(dialog.getByRole('alert')).toContainText('第 1 章');
    await expect(win.getByTestId('start-run')).toBeDisabled();
    await dialog.getByLabel('起始章').fill('1');
    await dialog.getByLabel('结束章').fill('1');
    await options.click();
    await expect(dialog).toContainText('你的问题、选段和第 1 章原文');
    await expect(dialog).toContainText('fake-model');
    await win.screenshot({ path: join(shots, 'ask-selection.png'), scale: 'css' });
    await win.route('**/v1/runs', route => route.fulfill({
      status: 503, json: { error: { code: 'MOCK', message: '模拟临时不可用' } },
    }), { times: 1 });
    await win.getByTestId('start-run').click();
    await expect(dialog.getByRole('alert')).toContainText('模拟临时不可用');
    await expect(question).toHaveValue(text);
    await expect(dialog.getByTestId('ask-passage')).toHaveText(quote);
    await win.getByTestId('start-run').click();
    await expect(win.getByTestId('run-question')).toContainText(text);
    const runs = (await api<Array<{ id: string; question: string | null }>>(win, 'GET', `/v1/books/${prepared.bookId}/runs`)).data;
    const asked = runs.find((run) => run.question)!;
    await expect(win.getByTestId('run-item-' + asked.id)).toContainText(quote.slice(0, 8));
    expect(asked.question).toBe(text);
    const detail = (await api(win, 'GET', `/v1/runs/${asked.id}`)).data;
    expect(detail).toMatchObject({ scope: { chapterFrom: 1, chapterTo: 1, selection: { chapter: 1, paragraph: expect.any(Number), quote } } });

    const answer = win.getByTestId('reading-answer');
    await expect(win.getByTestId('run-status')).toContainText('回答已完成');
    await expect(answer).toHaveCount(1);
    await expect(answer).toContainText('骨笼是远处发出轻响的东西');
    await expect(win.getByRole('heading', { name: text })).toBeVisible();
    await expect(win.getByTestId('reading-question')).toContainText(quote);
    await expect(win.getByRole('tablist', { name: '分析视图' })).toHaveCount(0);
    await expect(win.getByTestId('node-inspector')).toHaveCount(0);
    await expect(win.getByTestId('run-dock')).toHaveAttribute('data-open', 'false');
    for (const key of ['1', '2', '3', '4']) await win.keyboard.press(key);
    await expect(answer).toBeVisible();
    await expect(win.getByTestId('graph-canvas')).toHaveCount(0);
    await win.screenshot({ path: join(shots, 'ask-answer.png'), scale: 'css' });
    await win.getByTestId('answer-source').click();
    await expect(win.getByTestId('evidence-highlight')).toBeVisible();
    await expect(win.getByTestId('return-bar')).toContainText('骨笼是远处发出轻响的东西');
    await win.keyboard.press('Backspace');
    await expect(win.getByTestId('answer-source')).toBeFocused();
    await win.getByRole('button', { name: '修改问题再问' }).click();
    await expect(question).toHaveValue(text);
    await expect(dialog.getByTestId('ask-passage')).toHaveText(quote);
    await win.keyboard.press('Escape');
    await answer.getByRole('button', { name: '继续追问' }).click();
    await expect(win.getByTestId('composer-input')).toBeFocused();
    await win.getByTestId('composer-input').fill('还有哪些线索？');
    await win.getByTestId('composer-send').click();
    await expect(win.locator('.msg[data-role="ai"][data-status="complete"]')).toHaveCount(1);
    await expect(win.getByTestId('msg-ai')).toContainText('声音的节奏');
    await expect(win.getByTestId('keep-judgement')).toHaveCount(0);
    await expect(win.getByTestId('discussion-save-method')).toHaveCount(0);
    await expect(win.getByTestId('composer-input')).toBeFocused();
    await win.screenshot({ path: join(shots, 'ask-discussion.png'), scale: 'css' });
    await win.getByTestId('inspector-tab-detail').click();
    await win.getByTestId('node-edit').click();
    await expect(win.getByTestId('node-editor')).toContainText('补充说明（选填）');
    await expect(win.getByTestId('edit-type')).toHaveCount(0);
    await expect(win.locator('.attr-editor')).toHaveCount(0);
    await win.keyboard.press('Escape');
    await win.getByRole('button', { name: '收起回答详情' }).click();
    await win.getByTestId('run-item-' + prepared.runId).click();
    await expect(win.getByTestId('graph-canvas')).toBeVisible();
    await win.getByTestId('run-item-' + asked.id).click();
    await expect(answer).toBeVisible();
    // 窗口有 1024px 的物理下限，用缩放走到窄屏抽屉布局。
    await size(app, 1200, 900, 1.5);
    await expect(win.getByRole('button', { name: '打开分析索引' })).toBeVisible();
    await expect.poll(() => win.getByTestId('run-dock').evaluate(element => element.clientHeight)).toBeLessThan(44);
    await noHorizontalOverflow(win);
    await captureWindow(app, join(shots, 'ask-compact.png'));
    await answer.getByRole('button', { name: /继续追问/ }).click();
    await expect(win.getByRole('dialog', { name: '回答详情' }).getByTestId('composer-input')).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(answer.getByRole('button', { name: /继续追问/ })).toBeFocused();
    await answer.getByRole('button', { name: /继续追问/ }).click();
    const drawerCitation = win.getByRole('dialog', { name: '回答详情' }).getByTestId('ref-jump-0');
    await drawerCitation.click();
    await expect(win.getByTestId('evidence-highlight')).toBeVisible();
    await win.keyboard.press('Backspace');
    await expect(drawerCitation).toBeFocused();
    await win.keyboard.press('Escape');
    await size(app, 1440, 900);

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

test('旧版提问保留多条回答，逐条核对和返回时保持原来的详情', async () => {
  const { app, win, model, runId } = await prepareAnalyzed('old-question');
  try {
    // 用合成书已有的关系和证据模拟旧版提问的接口响应，不改本地数据。
    const question = '主人公刚醒来感受到了什么？';
    const path = '/v1/runs/' + runId;
    const run = (await api<Record<string, unknown>>(win, 'GET', path)).data;
    const graph = (await api<RunGraphResponse>(win, 'GET', path + '/graph')).data;
    const edge = graph.edges[0]!;
    const nodes = [edge.from, edge.to].map(id => ({
      ...graph.nodes.find(n => n.id === id)!, type: 'finding', typeLabel: '回答', typeQuestion: question,
    }));
    await win.route('**' + path, route => route.fulfill({ json: { ...run, lensVersion: 1, question, nodes } }));
    await win.route('**' + path + '/graph', route => route.fulfill({ json: { ...graph, nodes, edges: [edge] } }));
    await win.getByTestId('reader-analyze').click();
    const sections = win.getByTestId('reading-answer');
    await expect(sections).toHaveCount(2);
    await expect(win.getByTestId('graph-canvas')).toHaveCount(0);
    await expect(win.getByRole('heading', { name: question })).toBeVisible();
    await sections.first().getByRole('button', { name: '查看详情与修订' }).click();
    await expect(win.getByTestId('node-inspector')).toContainText(nodes[0]!.title);
    const link = sections.last().getByTestId('answer-source').first();
    await link.click();
    await expect(win.getByTestId('return-bar')).toContainText(nodes[1]!.title);
    await win.keyboard.press('Backspace');
    await expect(link).toBeFocused();
    await expect(win.getByTestId('node-inspector').locator('.inspector-title')).toHaveText(nodes[0]!.title);
  } finally {
    await app.close();
    await model.close();
  }
});

test('提问耗尽额度后能保留选段、问题和详略重新发送', async () => {
  const { app, win, model, bookId, sourceId } = await prepareAnalyzed('retry-question');
  try {
    const question = '这里是什么意思？';
    const selection = { chapter: 1, quote: '骨笼' };
    const result = await api<{ runId: string }>(win, 'POST', '/v1/runs', {
      bookId, lensKey: 'ask', lensVersion: 2, question, depth: 'deep', model: { sourceId, modelId: 'fake-model' },
      scope: { bookId, chapterFrom: 1, chapterTo: 1, selection },
      budget: { maxSteps: 1, maxChars: 50000, maxTokensOut: 10000 },
    });
    expect(result.status).toBe(200);
    await win.getByTestId('reader-analyze').click();
    await win.getByTestId('run-item-' + result.data.runId).click();
    await expect(win.getByTestId('reading-question')).toContainText('达到步数上限');
    await win.getByRole('button', { name: '重新提问' }).click();
    await expect(win.getByTestId('ask-question')).toHaveValue(question);
    await expect(win.getByTestId('ask-passage')).toHaveText(selection.quote);
    await expect(win.getByTestId('start-run-dialog')).toContainText('调整范围与详略 · 详答');
    await win.getByTestId('start-run').click();
    await expect(win.getByTestId('reading-answer')).toHaveCount(1);
    await expect(win.getByTestId('run-status')).toContainText('回答已完成');
  } finally {
    await app.close();
    await model.close();
  }
});
