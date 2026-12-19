import { expect, test } from '@playwright/test';
import { api, prepareAnalyzed } from './helpers';
import { importHistory } from './legacy';

test('旧入口退役，作答和复盘不会出现在记录、搜索和导航', async () => {
  const prepared = await prepareAnalyzed('retired');
  const { app, win } = prepared;
  try {
    await importHistory(prepared);
    await win.reload();
    await expect(win.getByRole('navigation', { name: '主导航' })).toBeVisible();
    await expect(win.getByRole('button', { name: '练习', exact: true })).toHaveCount(0);
    await win.getByRole('button',{name:'更多',exact:true}).click();
    await win.getByRole('button',{name:'最近记录',exact:true}).click();
    await expect(win.getByTestId('recent-work')).toContainText('第 1–2 章');
    await expect(win.getByTestId('records-page')).not.toContainText(/旧作答|练习|复测/);
    expect((await api(win, 'POST', '/v1/attempts/at_two/submit', {})).status).toBe(410);
    expect((await api(win, 'GET', '/v1/practice/recovery')).status).toBe(410);
    expect((await api(win, 'GET', '/v1/exercises')).status).toBe(410);
  } finally {
    await app.close();
    await prepared.model.close();
  }
});
