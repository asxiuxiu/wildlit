import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { api, exerciseFromNode, kill, launch, noHorizontalOverflow, open, prepareAnalyzed, shots, size } from './helpers';

test('S8：强杀后 Key 仍可解、备份、隔离恢复并切换、删工作区后数据回来、导出无敏感信息、诊断、外观、记录、损坏库提示', async () => {
  test.setTimeout(150_000);
  // 不复制预热好的系统主密钥：走真实的首次保存 Key（S8 §0.1）
  const fresh = { INKFRAME_E2E_LOCAL_STATE: '' };
  const prepared = await prepareAnalyzed('s8', fresh);
  let { app, win } = prepared;
  try {
    const exerciseId = await exerciseFromNode(win, prepared.runId, '被数到的会是谁');
    const exercise = (await api<{ attempts: Array<{ id: string }> }>(win, 'GET', `/v1/exercises/${exerciseId}`)).data;
    const attemptId = exercise.attempts[0]!.id;
    await api(win, 'POST', `/v1/attempts/${attemptId}/submit`, { content: { fields: { opening: '他醒来时嘴里全是铁锈味。', protagonist: '', desire: '', predicament: '', firstConflict: '', infoDelivery: '', expectation: '是谁在数数', hook: '' } } });
    await api(win, 'POST', `/v1/attempts/${attemptId}/freeze`);

    // 验收 8：保存 API Key 后强杀进程再启动，Key 仍可解、连通测试直接通过
    kill(app);
    app = await launch(prepared.dataDir, fresh);
    win = await open(app);
    const sources = (await api<Array<{ id: string; hasKey: boolean; keyUnreadable?: boolean }>>(win, 'GET', '/v1/sources')).data;
    expect(sources[0]).toMatchObject({ hasKey: true, keyUnreadable: false });
    expect((await api<{ ok: boolean }>(win, 'POST', `/v1/sources/${prepared.sourceId}/test`)).data.ok).toBe(true);

    // 验收 1：备份是单文件，manifest 计数与实际一致
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByTestId('settings-page-backup').click();
    await win.getByTestId('backup-now').click();
    await expect(win.getByTestId('backup-result')).toContainText('inkframe-backup-');
    await expect(win.getByTestId('backup-list').locator('li')).toHaveCount(1);
    await expect(win.getByTestId('backup-list')).toContainText('1 本书');
    await expect(win.getByTestId('backup-list')).toContainText('2 个版本');
    await win.screenshot({ path: join(shots, 's8-01-backup.png') });

    // 验收 2：恢复到隔离目录，三项校验通过，当前工作区不变
    const original = join(prepared.dataDir, 'workspace');
    const before = readFileSync(join(original, 'inkframe.db'));
    await win.getByTestId('restore-run').click();
    const report = win.getByTestId('restore-report');
    await expect(report).toHaveAttribute('data-ok', 'true');
    await expect(report).toContainText('三项校验全部通过');
    await expect(report.locator('li[data-ok="true"]')).toHaveCount(4);
    expect(readFileSync(join(original, 'inkframe.db')).length).toBe(before.length);

    // 验收 5：切换到恢复的工作区后删掉原工作区，全部数据都在
    await win.getByTestId('restore-switch').click();
    await win.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await api<{ dataDir: string }>(win, 'GET', '/v1/workspace').catch(() => ({ data: { dataDir: '' } }))).data.dataDir, { timeout: 30_000 }).toContain('inkframe-restore-');
    rmSync(original, { recursive: true, force: true });
    const restored = (await api<{ dataDir: string }>(win, 'GET', '/v1/workspace')).data.dataDir;
    expect((await api<unknown[]>(win, 'GET', '/v1/books')).data).toHaveLength(1);
    expect((await api<Array<{ attempts: unknown[] }>>(win, 'GET', '/v1/exercises')).data[0]!.attempts).toHaveLength(1);
    expect((await api<unknown[]>(win, 'GET', `/v1/exercises/${exerciseId}/versions`)).data).toHaveLength(2);

    // 验收 3、4：导出 JSON，导出包里没有 Key、本机路径、日志、索引
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByTestId('settings-page-export').click();
    await expect(win.getByTestId('settings-page')).toContainText('API Key 与请求头');
    await win.getByTestId('export-run').click();
    await expect(win.getByTestId('export-result')).toContainText('1 本书');
    const exportDir = join(prepared.dataDir, 'profile', 'exports');
    const exported = readFileSync(join(exportDir, readdirSync(exportDir).find((name) => name.endsWith('.json'))!), 'utf8');
    for (const needle of ['test-key', prepared.dataDir, prepared.dataDir.replace(/\\/g, '\\\\'), 'block_fts', 'tool_call', 'utf8-5ch.txt']) expect(exported).not.toContain(needle);

    // 验收 6：导出诊断前列出字段类别，内容只有事件、码、耗时、计数
    await win.getByTestId('settings-page-privacy').click();
    await win.getByTestId('diag-export').click();
    await expect(win.getByRole('dialog')).toContainText('不包含正文、密钥、请求头或完整路径');
    await win.getByRole('button', { name: '导出', exact: true }).click();
    await expect(win.getByTestId('diag-result')).toContainText('inkframe-diag-');
    const diag = readFileSync(join(exportDir, readdirSync(exportDir).find((name) => name.endsWith('.jsonl'))!), 'utf8');
    expect(diag).toContain('"code":"import.decode"');
    expect(diag).toContain('"code":"restore.ok"');
    expect(diag).not.toMatch(/[\u4e00-\u9fff]/);
    expect(diag).not.toContain(prepared.dataDir.replace(/\\/g, '\\\\'));

    // 外观：密度与动效只写根元素属性；阅读纸张色独立
    await win.getByTestId('settings-page-appearance').click();
    await win.getByTestId('density-compact').click();
    await expect(win.locator('html')).toHaveAttribute('data-density', 'compact');
    await win.getByTestId('motion-reduce').click();
    await expect(win.locator('html')).toHaveAttribute('data-motion', 'reduce');
    await win.getByTestId('settings-page-reading').click();
    await win.getByTestId('paper-cream').click();
    await expect(win.locator('html')).toHaveAttribute('data-paper', 'cream');
    await size(app, 1024, 768);
    await noHorizontalOverflow(win);
    await size(app, 1440, 900);

    // 记录：最近工作只来自真实数据
    await win.getByRole('button', { name: '记录', exact: true }).click();
    await expect(win.getByTestId('recent-work')).toContainText('练习 · ');
    await expect(win.getByTestId('recent-work')).toContainText('第 1–2 章');
    await win.screenshot({ path: join(shots, 's8-02-records.png') });

    // 验收 7：破坏数据库后启动——提示损坏并引导恢复，不静默清空
    await app.close();
    const file = join(restored, 'inkframe.db');
    for (const suffix of ['-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
    const garbage = Buffer.alloc(16384, 0x5a);
    writeFileSync(file, garbage);
    app = await launch(prepared.dataDir);
    win = await open(app);
    await expect(win.getByTestId('corrupt-page')).toContainText('工作区数据库已损坏');
    await expect(win.getByTestId('corrupt-page')).toContainText('原文件没有被改动或清空');
    await expect(win.getByTestId('restore-panel')).toBeVisible();
    await win.screenshot({ path: join(shots, 's8-03-corrupt.png') });
    expect(existsSync(file) && readFileSync(file).equals(garbage)).toBe(true);
  } finally {
    await app.close().catch(() => undefined);
    await prepared.model.close();
  }
});
