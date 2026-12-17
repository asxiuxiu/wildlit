import { expect, test } from '@playwright/test';
import { api, launch, open, prepareAnalyzed } from './helpers';
import { checkHistory, importHistory } from './legacy';

test('新版打开旧存档，跨重启导出提交、定稿、草稿和反馈', async () => {
  const prepared = await prepareAnalyzed('oldversions');
  let { app, win } = prepared;
  try {
    await importHistory(prepared);
    await app.close();
    app = await launch(prepared.dataDir);
    win = await open(app);
    await checkHistory(win);
    const result = await api<{ counts: Record<string, number> }>(win, 'POST', '/v1/export', { format: 'json' });
    expect(result.data.counts).toMatchObject({ exercise: 1, attempt: 2, artifact_version: 2, feedback: 1 });
    await expect(win.getByTestId('recovery-banner')).toHaveCount(0);
  } finally {
    await app.close();
    await prepared.model.close();
  }
});
