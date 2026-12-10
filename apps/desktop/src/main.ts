import { spawn, type ChildProcess } from 'node:child_process';
import { join, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron';

interface Handshake {
  port: number;
  token: string;
  pid?: number;
}

interface SecretRequest {
  kind: 'secret';
  id: number;
  op: 'encrypt' | 'decrypt' | 'delete' | 'has';
  sourceId: string;
  plaintext?: string;
}

interface SecretResponse {
  kind: 'secret';
  id: number;
  ok: boolean;
  available: boolean;
  maskedKey?: string | null;
  plaintext?: string;
  error?: string;
}

const repoRoot = resolve(__dirname, '../../..');

if (process.env.INKFRAME_USER_DATA) {
  app.setPath('userData', process.env.INKFRAME_USER_DATA);
}

/**
 * 测试在后台跑：窗口放到屏幕外、不抢焦点，也不因被遮挡而停止渲染。
 * 只由 Playwright 配置设置，正常启动不受影响。
 */
const background = process.env.INKFRAME_BACKGROUND_WINDOW === '1';
if (background) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
}
const serverEntry = join(repoRoot, 'packages', 'server', 'dist', 'main.js');
const rendererEntry = join(repoRoot, 'apps', 'renderer', 'dist', 'index.html');
const preloadEntry = join(__dirname, 'preload.js');

let core: ChildProcess | null = null;
let handshake: Handshake | null = null;
let stopping = false;
let windowRef: BrowserWindow | null = null;

function dataDir(): string {
  return process.env.INKFRAME_DATA_DIR ?? join(app.getPath('userData'), 'data');
}

function secretsDir(): string {
  return join(app.getPath('userData'), 'secrets');
}

function secretPath(sourceId: string): string {
  const safe = sourceId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(secretsDir(), `${safe}.bin`);
}

function maskKey(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length <= 8) return '••••';
  const head = trimmed.slice(0, 3);
  const tail = trimmed.slice(-4);
  return `${head}…${tail}`;
}

function handleSecret(request: SecretRequest): SecretResponse {
  const base: SecretResponse = {
    kind: 'secret',
    id: request.id,
    ok: false,
    available: safeStorage.isEncryptionAvailable(),
  };
  if (!base.available) {
    return { ...base, error: 'safeStorage unavailable' };
  }
  try {
    const file = secretPath(request.sourceId);
    if (request.op === 'encrypt') {
      const plaintext = request.plaintext ?? '';
      mkdirSync(secretsDir(), { recursive: true });
      const encrypted = safeStorage.encryptString(JSON.stringify({ apiKey: plaintext }));
      writeFileSync(file, encrypted);
      return { ...base, ok: true, maskedKey: maskKey(plaintext) };
    }
    if (request.op === 'decrypt') {
      if (!existsSync(file)) return { ...base, ok: false, error: 'not found' };
      const buffer = readFileSync(file);
      const parsed = JSON.parse(safeStorage.decryptString(buffer)) as { apiKey?: string };
      return { ...base, ok: true, plaintext: parsed.apiKey ?? '' };
    }
    if (request.op === 'has') {
      if (!existsSync(file)) return { ...base, ok: true, maskedKey: null };
      const buffer = readFileSync(file);
      const parsed = JSON.parse(safeStorage.decryptString(buffer)) as { apiKey?: string };
      return { ...base, ok: true, maskedKey: maskKey(parsed.apiKey ?? '') };
    }
    if (request.op === 'delete') {
      if (existsSync(file)) unlinkSync(file);
      return { ...base, ok: true };
    }
    return { ...base, error: 'unknown op' };
  } catch (error) {
    return { ...base, error: (error as Error).message };
  }
}

function startCore(): Promise<Handshake> {
  return new Promise((resolvePromise, reject) => {
    // 用系统 node 跑 core：better-sqlite3 是给系统 Node ABI 编译的。
    // Electron 自带的 Node ABI 不同，需要 @electron/rebuild，S0 不引入。
    const nodeBinary = process.env.INKFRAME_NODE ?? 'node';
    const child = spawn(nodeBinary, [serverEntry], {
      cwd: repoRoot,
      env: { ...process.env, INKFRAME_DATA_DIR: dataDir() },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    core = child;

    child.on('message', (message) => {
      const request = message as SecretRequest;
      if (request?.kind !== 'secret') return;
      const response = handleSecret(request);
      try {
        child.send(response);
      } catch {
        // core 已经退出
      }
    });

    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('本地服务启动超时（20 s），请检查 node 是否可用'));
    }, 20_000);

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(line) as Handshake;
          if (parsed.port && parsed.token) {
            if (settled) continue;
            settled = true;
            clearTimeout(timer);
            handshake = parsed;
            resolvePromise(parsed);
          }
        } catch {
          // 不是握手行，忽略
        }
      }
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      console.error('[core]', chunk.trimEnd());
    });

    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });

    child.on('exit', (code) => {
      if (core === child) core = null;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`本地服务退出（code ${code ?? 'null'}）`));
        return;
      }
      if (stopping) return;
      windowRef?.webContents.send('inkframe:core-status', 'down');
    });
  });
}

function stopCore(): void {
  stopping = true;
  if (core) {
    core.kill();
    core = null;
  }
  stopping = false;
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#141516',
    show: false,
    autoHideMenuBar: true,
    ...(background ? { x: -10000, y: -10000, skipTaskbar: true, focusable: true } : {}),
    title: '墨构 INKFRAME',
    webPreferences: {
      preload: preloadEntry,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      ...(background ? { backgroundThrottling: false } : {}),
    },
  });
  windowRef = win;
  win.once('ready-to-show', () => (background ? win.showInactive() : win.show()));
  win.on('closed', () => {
    if (windowRef === win) windowRef = null;
  });

  const devUrl = process.env.INKFRAME_RENDERER_URL;
  if (devUrl) await win.loadURL(devUrl);
  else await win.loadFile(rendererEntry);
}

ipcMain.on('inkframe:handshake', (event) => {
  event.returnValue = handshake
    ? { port: handshake.port, token: handshake.token, platform: process.platform }
    : { port: 0, token: '', platform: process.platform };
});

ipcMain.handle('inkframe:pick-file', async () => {
  const fixture = process.env.INKFRAME_E2E_FIXTURE;
  if (fixture) return fixture;
  const result = await dialog.showOpenDialog({
    title: '选择 TXT 文件',
    properties: ['openFile'],
    filters: [{ name: '文本文件', extensions: ['txt'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0] ?? null;
});

ipcMain.handle('inkframe:restart-core', async () => {
  stopCore();
  try {
    await startCore();
    windowRef?.reload();
    return { ok: true };
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      message: '本地服务重启失败',
      detail: (error as Error).message,
    });
    return { ok: false };
  }
});

ipcMain.on('inkframe:quit', () => {
  app.quit();
});

app.whenReady().then(async () => {
  try {
    await startCore();
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      message: '本地服务启动失败',
      detail: `${(error as Error).message}\n\n请确认已安装 Node 22 并完成 pnpm build。`,
    });
    app.quit();
    return;
  }
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  stopCore();
});
