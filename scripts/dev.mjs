import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const renderer = join(root, 'apps/renderer');
const require = createRequire(import.meta.url);
const check = process.argv.includes('--check');
const debug = process.argv.includes('--debug');
const electron = require('electron');
const entry = join(root, 'apps/desktop/dist/main.js');
const profile = check ? mkdtempSync(join(tmpdir(), 'inkframe-dev-check-'))
  : resolve(process.env.INKFRAME_DEV_HOME || join(homedir(), '.inkframe', 'dev'));
mkdirSync(profile, { recursive: true });

let vite;
let compiler;
let desktop;
let stopping = false;
let restart = false;

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  compiler?.kill();
  if (desktop?.connected) desktop.disconnect();
  await vite?.close();
  if (check) rmSync(profile, { recursive: true, force: true, maxRetries: 8 });
}

function launch(env) {
  if (stopping) return;
  if (desktop) {
    restart = true;
    if (desktop.connected) desktop.disconnect();
    return;
  }
  restart = false;
  const args = debug ? ['--inspect=127.0.0.1:9229', entry] : [entry];
  desktop = spawn(electron, args, { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  desktop.on('error', fail);
  desktop.once('exit', (code) => {
    desktop = undefined;
    if (restart && !stopping) launch(env);
    else void stop(code ?? 1);
  });
}

function fail(error) {
  console.error('[dev]', error.message);
  void stop(1);
}

async function smoke(env) {
  const { _electron } = await import('@playwright/test');
  const app = await _electron.launch({ executablePath: electron, args: [entry], cwd: root, env });
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (error) => console.error(error.message));
    await page.getByRole('button', { name: '数据与设置' }).click({ timeout: 30000 });
    await page.getByTestId('settings-page-sync').click();
    await page.getByTestId('sync-wizard').waitFor({ timeout: 10000 });
    if (!page.url().startsWith(env.INKFRAME_RENDERER_URL)) throw new Error('未加载 Vite 页面');
    console.info('[dev] Vite、Electron、预加载桥接和本地服务检查通过');
  } finally {
    await app.close();
  }
}

async function main() {
  // 先验证当前 Node ABI，避免服务启动后才发现 SQLite 原生模块不可用。
  try {
    const Database = createRequire(join(root, 'packages/db/package.json'))('better-sqlite3');
    new Database(':memory:').close();
  } catch (error) {
    throw new Error(`SQLite 加载失败。请使用原生架构的 Node 24，执行 pnpm install --frozen-lockfile 和 pnpm rebuild better-sqlite3。\n${error.message}`);
  }
  const { createServer } = await import(pathToFileURL(require.resolve('vite', { paths: [renderer] })).href);
  vite = await createServer({ root: renderer, server: { host: '127.0.0.1', strictPort: false }, clearScreen: false });
  await vite.listen();
  const url = vite.resolvedUrls.local[0];
  const env = {
    ...process.env, INKFRAME_NODE: process.execPath, INKFRAME_USER_DATA: profile,
    INKFRAME_DATA_DIR: join(profile, 'data'), INKFRAME_CONFIG_DIR: profile,
    INKFRAME_RENDERER_URL: url, INKFRAME_DEV: '1', INKFRAME_DEBUG: debug ? '1' : '0',
    ...(check ? { INKFRAME_BACKGROUND_WINDOW: '1' } : {}),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  console.info(`[dev] ${process.platform}/${process.arch} · Node ${process.version} · ${url}\n[dev] 开发目录 ${profile}`);
  if (debug) console.info('[dev] 主进程 127.0.0.1:9229 · 本地服务 127.0.0.1:9230');
  const args = [require.resolve('typescript/bin/tsc'), '-b', '--pretty', 'false', '--locale', 'en'];
  if (!check) args.push('--watch', '--preserveWatchOutput');
  compiler = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = createInterface({ input: compiler.stdout });
  lines.on('line', (line) => {
    console.info(line);
    // 一轮项目引用全部编译通过后再重启，错误期间保留上一版窗口。
    if (!check && line.includes('Found 0 errors. Watching for file changes.')) launch(env);
  });
  if (!check) {
    console.info('[dev] 输入 r 回车重启桌面，q 回车退出，F12 切换开发者工具');
    const input = createInterface({ input: process.stdin });
    input.on('line', (command) => {
      if (command.trim() === 'r' && desktop) launch(env);
      if (command.trim() === 'q') void stop();
    });
    compiler.once('exit', () => { input.close(); process.stdin.pause(); });
  }
  const [code] = await once(compiler, 'exit');
  if (stopping) return;
  if (!check || code !== 0) throw new Error('TypeScript 编译进程已退出，请检查上方的错误。');
  await smoke(env);
  await stop();
}

process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
main().catch(fail);

