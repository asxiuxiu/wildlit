import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { api, exerciseFromNode, kill, launch, noHorizontalOverflow, open, prepareAnalyzed, shots, size } from './helpers';

test('版本：多次提交成版本、定稿拦截、基于版本重写、字段比较、回看旧版、强杀后恢复提示、结束练习', async () => {
  test.setTimeout(120_000);
  const prepared = await prepareAnalyzed('versions');
  let { app, win } = prepared;
  try {
    const exerciseId = await exerciseFromNode(win, prepared.runId, '被数到的会是谁');
    await win.getByRole('button', { name: '练习', exact: true }).click();
    await win.getByTestId(`practice-row-${exerciseId}`).click();
    const rail = win.getByTestId('version-rail');

    // 第 1 轮：提交 → 继续修改 → 再提交，两次提交各成一个版本
    await win.getByTestId('opening-opening').fill('他醒来时嘴里全是铁锈味。');
    await win.getByTestId('opening-expectation').fill('读者想知道他能否脱身');
    await win.getByTestId('opening-firstConflict').fill('狱卒搜身');
    await win.getByTestId('attempt-submit').click();
    await win.getByRole('button', { name: '仍然提交' }).click();
    await expect(win.getByTestId('feedback-hard')).toContainText('项未满足');
    await win.getByTestId('attempt-reopen').click();
    await expect(win.getByTestId('opening-expectation')).not.toHaveAttribute('readonly', '');
    await expect(win.getByTestId('feedback-notice')).toContainText('提交 1的反馈');
    await win.getByTestId('opening-hook').fill('计数停在了他的名字上');
    await win.getByTestId('attempt-submit').click();
    await win.getByRole('button', { name: '仍然提交' }).click();
    await expect(rail.getByTestId('version-1-2')).toContainText('提交 2');
    await expect(rail.getByTestId('version-1-1')).toContainText('提交 1');

    // 验收 5：定稿后再编辑被拦截，提示新建一轮
    await win.getByTestId('attempt-freeze').click();
    await win.getByRole('button', { name: '定稿', exact: true }).click();
    await expect(win.getByTestId('attempt-readonly-note')).toContainText('要改请基于它新建一轮');
    await expect(rail.getByTestId('version-1-3')).toContainText('定稿');
    const attempt1 = (await api<{ attempts: Array<{ id: string }> }>(win, 'GET', `/v1/exercises/${exerciseId}`)).data.attempts[0]!.id;
    const blocked = await api<{ error: { code: string; message: string } }>(win, 'POST', `/v1/attempts/${attempt1}/autosave`, { content: { fields: { opening: '改', protagonist: '', desire: '', predicament: '', firstConflict: '', infoDelivery: '', expectation: '', hook: '' } } });
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe('ATTEMPT_FROZEN');

    // 验收 1：重写生成第 2 轮，内容来自定稿版本；第 1 轮保留只读
    await win.getByTestId('attempt-rewrite').click();
    await expect(rail.getByTestId('round-2')).toContainText('当前草稿');
    await expect(rail.getByTestId('round-1')).toContainText('已关闭');
    await expect(win.getByTestId('opening-hook')).toHaveValue('计数停在了他的名字上');
    await win.getByTestId('opening-expectation').fill('读者想知道他为什么不敢用那把刀');
    await win.getByTestId('opening-firstConflict').fill('');
    await win.getByTestId('opening-firstConflict').blur();
    await expect(win.getByTestId('save-state')).toContainText('自动保存于');

    // 验收 2、6：比较定稿快照与当前草稿，字段级变化方向正确
    await win.getByTestId('open-compare').click();
    await expect(win.getByTestId('compare-left')).toHaveValue(/.+/);
    await expect(win.getByTestId('compare-summary')).toContainText('1 处修改 · 1 处删除');
    await expect(win.getByTestId('compare-item-expectation')).toHaveAttribute('data-status', 'modified');
    await expect(win.getByTestId('compare-item-expectation')).toContainText('读者想知道他能否脱身');
    await expect(win.getByTestId('compare-item-firstConflict')).toHaveAttribute('data-status', 'removed');
    await win.getByTestId('compare-only-changes').check();
    await expect(win.getByTestId('compare-item-opening')).toHaveCount(0);
    await win.getByTestId('change-list').getByRole('button', { name: /首个冲突/ }).click();
    await expect(win.getByTestId('compare-item-firstConflict')).toHaveAttribute('data-flash', 'true');
    await win.screenshot({ path: join(shots, 's6-01-compare.png') });
    await size(app, 1024, 768);
    await noHorizontalOverflow(win);
    await size(app, 1440, 900);

    // 验收 3：回看旧版，内容完整、不可编辑
    await rail.getByTestId('version-1-1').click();
    await expect(win.getByTestId('version-view')).toBeVisible();
    await expect(win.getByTestId('opening-expectation')).toHaveValue('读者想知道他能否脱身');
    await expect(win.getByTestId('opening-hook')).toHaveValue('');
    await expect(win.getByTestId('opening-expectation')).toHaveAttribute('readonly', '');
    await expect(win.getByTestId('feedback-notice')).toContainText('提交 1');
    await win.screenshot({ path: join(shots, 's6-02-version.png') });

    // 验收 4：编辑中强杀，重开在顶部提示已恢复，继续编辑看到最近自动保存
    kill(app);
    app = await launch(prepared.dataDir);
    win = await open(app);
    await expect(win.getByTestId('recovery-banner')).toContainText('上次编辑未提交，已恢复');
    await expect(win.getByTestId('recovery-banner')).toContainText('第 2 轮');
    await win.getByTestId('recovery-open').click();
    await expect(win.getByTestId('opening-expectation')).toHaveValue('读者想知道他为什么不敢用那把刀');
    await expect(win.getByTestId('recovery-banner')).toHaveCount(0);

    // 结束练习：所有轮次只读
    await win.getByTestId('close-exercise').click();
    await win.getByRole('button', { name: '结束练习' }).last().click();
    await expect(win.getByTestId('attempt-readonly-note')).toContainText('练习已结束');
    await expect(win.getByTestId('opening-expectation')).toHaveAttribute('readonly', '');
    await expect(win.getByTestId('practice-sidebar')).toContainText('已结束');
  } finally {
    await app.close().catch(() => undefined);
    await prepared.model.close();
  }
});
