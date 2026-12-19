import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Topic, TopicTurn } from '@inkframe/shared';
import { api, captureWindow, launch, noHorizontalOverflow, open, shots, size } from './helpers';

test('管理话题里可以只读核对另一台设备留下的原话，窄窗口可用键盘展开和收起', async () => {
  mkdirSync(shots, { recursive:true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-sync-compare-'));
  const app = await launch(dataDir);
  try {
    const win = await open(app);
    const at = '2026-12-19T12:00:00.000Z';
    const turn = (message:string):TopicTurn => ({
      id:randomUUID(), at, message, branch:'', mode:'follow', organize:false, only:false,
      exclude:[], sources:[], chat:false, done:true, correction:false, excluded:false,
    });
    const common = turn('周末一起出门。');
    const topic:Topic = { id:randomUUID(), revision:3, updatedAt:at, title:'沿河走走', purpose:'collect',
      turns:[common, turn('从旧码头往南走。')], paused:false, archived:false,
      ideas:[], ties:[], question:'', branches:[], versions:[] };
    topic.syncConflicts = [{ ...topic, revision:2, turns:[common, { ...turn('我打算去看潮水。'), chat:true, answer:'你提到了退潮时的岸边。' }] }];
    const path = join(dataDir, 'conflict.json');
    const row = { id:topic.id, revision:topic.revision, content:JSON.stringify(topic), updated_at:at };
    writeFileSync(path, JSON.stringify({ format:'inkframe-export', version:1, tables:{ topic:[row] }, lenses:[] }));
    expect((await api(win, 'POST', '/v1/import', { path })).status).toBe(200);
    await win.reload();
    await win.locator('.rail-line').filter({ hasText:topic.title }).click();
    await expect(win.getByTestId('studio-turn')).toHaveCount(2);
    await expect(win.getByText('我打算去看潮水。')).toHaveCount(0);
    const manage = win.getByRole('button', { name:'管理', exact:true });
    await manage.click();
    const dialog = win.getByRole('dialog');
    await dialog.getByRole('button', { name:/核对同步冲突/ }).press('Enter');
    await expect(dialog).toContainText('从旧码头往南走。');
    await expect(dialog).toContainText('我打算去看潮水。');
    await expect(dialog).toContainText('你提到了退潮时的岸边。');
    await expect(dialog).not.toContainText(common.message);
    await dialog.getByLabel('显示两版相同的内容').press('Space');
    await expect(dialog.getByText(common.message)).toHaveCount(2);
    await size(app, 1100, 780, 2);
    await dialog.getByText('我打算去看潮水。').scrollIntoViewIfNeeded();
    await noHorizontalOverflow(win);
    await captureWindow(app, join(shots, 'sync-conflict.png'));
    await dialog.getByRole('button', { name:/收起对照/ }).press('Enter');
    await expect(dialog).not.toContainText('我打算去看潮水。');
    await win.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect((await api<Topic>(win, 'GET', '/v1/topics/' + topic.id)).data).toEqual(topic);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive:true, force:true, maxRetries:8 });
  }
});
