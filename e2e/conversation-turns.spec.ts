import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Topic, TopicRequest } from '@inkframe/shared';
import { listenLocal } from '../packages/server/src/listen';
import { api, launch, noHorizontalOverflow, open, shots } from './helpers';

test('随聊留白保留原话且跳过整理，接话带上前情，真正的空回复仍能重试', async () => {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-turns-'));
  const opening = '新搬来的楼上住户，走路总绕开一块地板。';
  const question = '你怎么发现的？';
  const pause = '我想想。';
  const marker = '【等对方说完】';
  const continuation = '想起来了。那天我上去还电钻，正好看见了。';
  const answer = '哦，你当时就在他家啊。';
  const request = '我上去还的什么来着？';
  const recovered = '电钻。';
  const calls: { role: string; content: string }[][] = [];
  let empty = true;
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const { messages } = JSON.parse(body);
      calls.push(messages);
      const current = messages.at(-1).content;
      const content = current.endsWith(request) ? (empty ? '' : '【回答】' + recovered)
        : current.endsWith(continuation) ? '【接话】' + answer : current.endsWith(pause) ? marker : '【接话】' + question;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  const app = await launch(dataDir);
  try {
    const port = await listenLocal(server);
    const win = await open(app);
    const modelId = 'mock-conversation';
    const source = await api<{ id: string }>(win, 'POST', '/v1/sources', {
      name: '模拟随聊', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'test-key',
      models: [{ id: modelId, displayName: modelId, contextWindow: null }],
    });
    expect(source.status).toBe(200);
    expect((await api(win, 'PUT', '/v1/settings/default-model', { sourceId: source.data.id, modelId })).status).toBe(200);
    await win.reload();
    const runs: TopicRequest[] = [];
    win.on('request', req => {
      if (req.method() === 'POST' && /\/v1\/topics\/[^/]+\/model$/.test(new URL(req.url()).pathname)) runs.push(req.postDataJSON());
    });
    const button = (name: string) => win.getByRole('button', { name, exact: true });
    const input = win.getByLabel('写下想法');
    const turns = win.getByTestId('studio-turn');
    const send = async (message: string) => {
      await input.fill(message);
      await expect(button('发送')).toBeEnabled();
      await input.press('Enter');
    };
    const topic = async () => (await api<Topic[]>(win, 'GET', '/v1/topics')).data[0]!;
    await expect(button('切换对话模型')).toContainText(modelId);
    await send(opening);
    await expect(turns.first().locator('[data-speaker="ai"]')).toHaveText(question);

    await button('添加材料').click();
    await win.getByLabel('自动整理').check();
    await win.keyboard.press('Escape');
    await send(pause);
    const waiting = turns.nth(1);
    const read = waiting.getByRole('status').filter({ hasText: '墨团已读' });
    await expect(read).toBeVisible();
    await expect(button('添加材料')).toBeEnabled();
    await expect(waiting.locator('[data-speaker="author"]')).toHaveText(pause);
    await expect(waiting.locator('[data-speaker="ai"]')).toHaveCount(0);
    await expect(button('重试回复')).toHaveCount(0);
    await expect(button('只重试整理')).toHaveCount(0);
    await expect(win.locator('body')).not.toContainText(marker);
    const saved = await topic();
    expect(saved.turns[1]).toMatchObject({ message: pause, chat: true, waiting: true, done: true, organize: false });
    expect(saved.turns[1]?.answer).toBeUndefined();
    expect(saved.ideas).toEqual([]);
    expect(JSON.stringify(saved)).not.toContain(marker);
    expect(runs.map(r => r.task)).toEqual(['reply', 'reply']);
    expect(calls).toHaveLength(2);
    await win.screenshot({ path: join(shots, 'conversation-waiting.png'), scale: 'css', animations: 'disabled' });

    await button('添加材料').click();
    await win.getByLabel('自动整理').uncheck();
    await win.keyboard.press('Escape');
    await input.fill(continuation);
    await win.getByRole('button', { name: /本轮范围/ }).click();
    const preview = win.getByRole('dialog', { name: '本轮发送范围' });
    await expect(preview.getByText(pause, { exact: true })).toBeVisible();
    await expect(preview).not.toContainText(marker);
    await button('回到输入').click();
    await input.press('Enter');
    await expect(turns.nth(2).locator('[data-speaker="ai"]')).toHaveText(answer);
    expect(calls).toHaveLength(3);
    const history = calls[2]!.filter(m => m.role !== 'system');
    expect(history.filter(m => m.role === 'assistant')).toEqual([{ role: 'assistant', content: question }]);
    const userText = history.filter(m => m.role === 'user').map(m => m.content).join('\n');
    expect(userText).toContain(opening);
    expect(userText).toContain(pause);
    expect(userText.indexOf(pause)).toBeLessThan(userText.indexOf(continuation));
    expect(JSON.stringify(history)).not.toContain(marker);
    await noHorizontalOverflow(win);
    await win.screenshot({ path: join(shots, 'conversation-turns.png'), scale: 'css', animations: 'disabled' });

    await send(request);
    await expect(button('重试回复')).toBeVisible();
    await expect(turns).toHaveCount(4);
    await expect(turns.last()).toContainText(request);
    await expect(turns.last()).not.toContainText('墨团已读');
    const failed = (await topic()).turns[3]!;
    expect(failed.waiting).toBeUndefined();
    expect(failed.answer).toBeUndefined();
    empty = false;
    await button('重试回复').click();
    await expect(turns.last().locator('[data-speaker="ai"]')).toHaveText(recovered);
    await expect(turns).toHaveCount(4);
    await expect(button('重试回复')).toHaveCount(0);
    await expect(read).toBeVisible();
    expect(runs.map(r => r.task)).toEqual(Array(5).fill('reply'));
    expect(runs.slice(-2).map(r => r.turnId)).toEqual([failed.id, failed.id]);
    expect((await topic()).turns[3]).toMatchObject({ id: failed.id, message: request, answer: recovered });
  } finally {
    server.closeAllConnections();
    server.close();
    await app.close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 8 });
  }
});
