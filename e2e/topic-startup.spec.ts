import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openStore } from '../packages/db';
import { seed } from '../packages/server/test/conversationReplay';
import { launch, open } from './helpers';

// INKFRAME_E2E_TOPIC_COUNT=10000 可复测万条库。建库和首次启动都不计入重启耗时。
test('合成话题库重启后可直接输入，首屏只取最近对话目录', async ({}, info) => {
  const count = Number(process.env.INKFRAME_E2E_TOPIC_COUNT ?? 1000);
  if (!Number.isInteger(count) || count < 41 || count > 10000) {
    throw new Error('INKFRAME_E2E_TOPIC_COUNT 应为 41 到 10000 之间的整数。');
  }
  const dir = mkdtempSync(join(tmpdir(),'wildlit-topic-startup-'));
  try {
    const repos = openStore(join(dir,'workspace','inkframe.db'));
    try {
      repos.db.transaction(() => {
        for (let i=1; i<=count; i++) seed(repos,'启动基准 '+i,'站台上的伞一直是干的。');
      })();
      expect(repos.db.prepare('SELECT count(*) FROM topic').pluck().get()).toBe(count);
    } finally { repos.db.close(); }

    const first = await launch(dir);
    try {
      const win = await open(first);
      await expect(win.locator('.rail-line')).toHaveCount(40);
    } finally { await first.close(); }

    const started = performance.now();
    const app = await launch(dir);
    try {
      const requests:string[] = [];
      app.context().on('request',req => requests.push(new URL(req.url()).pathname));
      const win = await open(app);
      const input = win.getByLabel('写下想法');
      await expect(input).toBeFocused();
      await win.keyboard.insertText('重启后的第一句话');
      await expect(input).toHaveValue('重启后的第一句话');
      const inputMs = Math.round(performance.now()-started);

      const recent = win.locator('.rail-line');
      await expect(recent).toHaveCount(40);
      await expect(recent.first()).toHaveAttribute('title',/^启动基准 /);
      await expect(win.locator('.rail-recent').getByRole('button',{name:'加载更多'})).toBeVisible();
      // 进程启动早于 Playwright 挂载监听，用浏览器的资源记录补齐先完成的请求。
      const resources = await win.evaluate(() => performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
      const directoryRequests = resources.filter(path => path === '/v1/topic-directory').length;
      const whole = [...new Set([...requests,...resources].filter(path => /^\/v1\/topics(?:\/[a-f0-9-]+)?$/.test(path)))];
      const result = { platform:process.platform, topics:count, inputMs, firstPage:await recent.count(), directoryRequests, wholeOrDetailRequests:whole.length };
      console.log('[topic-startup]', JSON.stringify(result));
      await info.attach('topic-startup.json',{body:JSON.stringify(result,null,2),contentType:'application/json'});
      expect(whole).toEqual([]);
      expect(directoryRequests).toBeGreaterThan(0);
      expect(directoryRequests).toBeLessThan(Math.ceil(count/40));
    } finally { await app.close(); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
