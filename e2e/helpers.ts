import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeModel, type FakeModel } from './fakeModel';

const electronPath = require('electron') as unknown as string;
export const repoRoot = resolve(__dirname, '..');
const mainPath = join(repoRoot, 'apps', 'desktop', 'dist', 'main.js');
export const fixture = join(repoRoot, 'fixtures', 'synthetic', 'utf8-5ch.txt');
export const shots = join(repoRoot, 'e2e', '.artifacts', 'shots');

export function launch(dataDir: string, env: Record<string, string> = {}): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronPath,
    args: [mainPath],
    env: { ...process.env, INKFRAME_DATA_DIR: join(dataDir, 'workspace'), INKFRAME_USER_DATA: join(dataDir, 'profile'), INKFRAME_E2E_FIXTURE: fixture, ...env },
  });
}

/** 强杀：连同本地服务子进程一起结束，不给任何保存的机会 */
export function kill(app: ElectronApplication): void {
  const pid = app.process().pid;
  if (!pid) return;
  if (process.platform === 'win32') execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
  else process.kill(-pid, 'SIGKILL');
}

export async function size(app: ElectronApplication, width: number, height: number, zoom = 1): Promise<void> {
  await app.evaluate(({ BrowserWindow }, args) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(args.width, args.height);
    target?.webContents.setZoomFactor(args.zoom);
  }, { width, height, zoom });
}

export async function api<T>(win: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  return win.evaluate(async ({ method, path, body }) => {
    const bridge = (window as unknown as { inkframe: { port: number; token: string } }).inkframe;
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': bridge.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  }, { method, path, body });
}

export async function noHorizontalOverflow(win: Page): Promise<void> {
  const overflow = await win.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

export async function open(app: ElectronApplication): Promise<Page> {
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await size(app, 1440, 900);
  return win;
}

export interface Prepared { dataDir: string; model: FakeModel; app: ElectronApplication; win: Page; sourceId: string; runId: string; bookId: string }

/**
 * 公共准备：导入合成书、配置假模型、跑一次两章分析（假模型几乎不留间隔）。
 * 只走一次界面导入，其余经接口，让每个用例把时间花在它自己要验证的东西上。
 */
export async function prepareAnalyzed(prefix: string, env: Record<string, string> = {}): Promise<Prepared> {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), `inkframe-e2e-${prefix}-`));
  const model = await startFakeModel(10, 10);
  const app = await launch(dataDir, env);
  const win = await open(app);
  // 首次保存 API Key 要等系统主密钥落盘（约 10 秒内），和导入并行，不让每个用例都干等
  const sourcePromise = api<{ id: string }>(win, 'POST', '/v1/sources', { name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, apiKey: 'test-key', models: [{ id: 'fake-model', displayName: 'Fake', contextWindow: null }] });
  await win.getByTestId('import-book').click();
  await win.getByTestId('choose-file').click();
  await expect(win.getByText('识别章节')).toBeVisible({ timeout: 60_000 });
  await win.getByTestId('wizard-next').click();
  await win.getByTestId('wizard-confirm').click();
  await expect(win.getByTestId('chapter-title')).toHaveText('第1章 夜行', { timeout: 60_000 });
  const source = (await sourcePromise).data;
  await api(win, 'PUT', '/v1/settings/default-model', { sourceId: source.id, modelId: 'fake-model' });
  const books = (await api<Array<{ id: string }>>(win, 'GET', '/v1/books')).data;
  const bookId = books[0]!.id;
  await api(win, 'POST', '/v1/lens/seed-builtins');
  const lens = (await api<Array<{ key: string; version: number }>>(win, 'GET', '/v1/lens')).data.find((item) => item.key === 'golden3')!;
  const run = (await api<{ runId: string }>(win, 'POST', '/v1/runs', { bookId, lensKey: lens.key, lensVersion: lens.version, scope: { bookId, chapterFrom: 1, chapterTo: 2 }, model: { sourceId: source.id, modelId: 'fake-model' } })).data;
  await expect.poll(async () => (await api<{ status: string }>(win, 'GET', `/v1/runs/${run.runId}`)).data.status, { timeout: 60_000 }).toBe('done');
  return { dataDir, model, app, win, sourceId: source.id, runId: run.runId, bookId };
}

/** 经接口从一个节点建练习并开始第 1 轮（新建练习的界面由 practice.spec.ts 覆盖） */
export async function exerciseFromNode(win: Page, runId: string, title: string): Promise<string> {
  const graph = (await api<{ nodes: Array<{ id: string; title: string }> }>(win, 'GET', `/v1/runs/${runId}/graph`)).data;
  const node = graph.nodes.find((item) => item.title === title)!;
  const draft = (await api<{ spec: unknown }>(win, 'GET', `/v1/exercises/draft?sourceKind=node&sourceId=${node.id}`)).data;
  const exerciseId = (await api<{ exerciseId: string }>(win, 'POST', '/v1/exercises', { sourceKind: 'node', sourceId: node.id, spec: draft.spec })).data.exerciseId;
  await api(win, 'POST', `/v1/exercises/${exerciseId}/attempts`, {});
  return exerciseId;
}
