import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { listenLocal } from '../packages/server/src/listen';
import { trialCases, trialOutputLimit, trialSystem } from '../packages/shared/src/modelTrials';
import { ModelTrialRequestSchema, type SourceSummary, type TrialKind } from '../packages/shared/src/schemas/source';
import { api, captureWindow, launch, noHorizontalOverflow, open, shots, size } from './helpers';

test('模型试聊只发送预览的样本，失败可重试，关闭后只留判定和用量', async () => {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-trial-'));
  const providerCalls: unknown[] = [];
  const samples = { structured: '{"label":{"color":"青"}}', correction: '红色', short: '门外还有一位值班的。' };
  let stopped = false;
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      providerCalls.push(payload);
      if (payload.model === 'trial-main') {
        res.once('close', () => { stopped = true; });
        return; // 让最后一次请求等待用户取消。
      }
      const failed = providerCalls.length === 1;
      const prompt = payload.messages?.[1]?.content;
      const content = prompt === trialCases.structured.prompt ? samples.structured
        : prompt === trialCases.correction.prompt ? samples.correction : samples.short;
      res.writeHead(failed ? 400 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(failed ? { error: { message: '模拟请求失败' } } : {
        choices: [{ message: { content } }], usage: { prompt_tokens: 80, completion_tokens: 9 },
      }));
    });
  });
  const app = await launch(dataDir);
  try {
    const port = await listenLocal(server);
    const win = await open(app);
    const requests: unknown[] = [];
    win.on('request', req => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/v1/model-trials') requests.push(req.postDataJSON());
    });
    const source = await api<{ id: string }>(win, 'POST', '/v1/sources', {
      name: '试聊用模拟来源', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'test-key',
      models: ['trial-main', 'trial-second'].map(id => ({ id, displayName: id, contextWindow: null })),
    });
    expect(source.status).toBe(200);
    const sourceId = source.data.id;
    const defaultModel = { sourceId, modelId: 'trial-main' };
    expect((await api(win, 'PUT', '/v1/settings/default-model', defaultModel)).status).toBe(200);
    const readSource = async () => (await api<SourceSummary[]>(win, 'GET', '/v1/sources')).data.find(s => s.id === sourceId)!;
    const version = (await readSource()).trialVersion;
    await win.reload();
    await win.getByRole('button', { name: '数据与设置' }).click();
    await win.getByTestId('settings-tab-models').click();
    const trial = win.getByRole('button', { name: '试聊', exact: true });
    await trial.click();
    const dialog = win.getByRole('dialog', { name: '模型试聊' });
    const model = dialog.getByLabel('试聊模型');
    const kind = dialog.getByLabel('试聊项目');
    const send = dialog.getByRole('button', { name: '发送一次' });
    const status = dialog.getByRole('status');
    await expect(model).toBeFocused();
    await model.selectOption('trial-second');
    await kind.selectOption('correction');
    await dialog.locator('summary').click();
    await expect(dialog.getByText(trialCases.correction.prompt)).toBeVisible();
    await kind.selectOption('structured');
    await expect(dialog.getByText(trialCases.structured.prompt)).toBeVisible();
    await expect(dialog.getByText(trialSystem)).toBeVisible();
    expect(requests).toHaveLength(0);
    expect(providerCalls).toHaveLength(0);

    await send.click();
    await expect(dialog.getByRole('alert')).toContainText('未收到试聊回复');
    await expect(model).toHaveValue('trial-second');
    await expect(kind).toHaveValue('structured');
    await expect(send).toBeEnabled();
    expect(providerCalls).toHaveLength(1);
    expect((await readSource()).trials).toEqual([]);
    const check = async (item: TrialKind, result: string) => {
      await kind.selectOption(item);
      await send.click();
      await expect(status).toContainText('本次 · ' + result);
      await expect(status).toContainText(samples[item]);
      await expect(dialog.getByRole('alert')).toHaveCount(0);
    };
    await check('structured', '符合示例');
    await win.screenshot({ path: join(shots, 'model-trial.png'), scale: 'css', animations: 'disabled' });
    await check('correction', '与示例不符');
    await size(app, 1100, 760, 1.5);
    await check('short', '收到回复');
    await expect(status).toBeInViewport({ratio:0.95});
    await noHorizontalOverflow(win);
    await win.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await captureWindow(app,join(shots, 'model-trial-zoom.png'));
    await win.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trial).toBeFocused();
    await trial.click();
    await expect(status).not.toContainText('收到回复');
    await model.selectOption('trial-second');
    await expect(status).toContainText('上次 · 收到回复');
    await expect(dialog).not.toContainText(samples.short);
    const items: TrialKind[] = ['structured', 'structured', 'correction', 'short'];
    expect(requests.map(r => ModelTrialRequestSchema.parse(r))).toEqual(items.map(kind => ({
      sourceId, modelId: 'trial-second', version, kind,
    })));
    expect(providerCalls).toEqual(items.map(kind => ({
      model: 'trial-second', max_tokens: trialOutputLimit, stream: false,
      messages: [{ role: 'system', content: trialSystem }, { role: 'user', content: trialCases[kind].prompt }],
    })));
    const saved = (await readSource()).trials;
    expect(saved).toHaveLength(3);
    expect(saved).toContainEqual(expect.objectContaining({ kind: 'short', result: 'received', tokensIn: 80, tokensOut: 9 }));
    expect(JSON.stringify(saved)).not.toContain(samples.short);
    expect((await api(win, 'GET', '/v1/settings/default-model')).data).toEqual(defaultModel);

    await model.selectOption('trial-main');
    await send.click();
    await expect.poll(() => providerCalls.length).toBe(5);
    await expect(send).toBeDisabled();
    await dialog.getByRole('button', { name: '停止并关闭' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => stopped).toBe(true);
    expect((await readSource()).trials).toEqual(saved);
  } finally {
    server.closeAllConnections();
    server.close();
    await app.close();
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 8 });
  }
});
