import { spawn, type ChildProcess } from 'node:child_process';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';

interface Handshake {
  port: number;
  token: string;
  pid?: number;
}

const repoRoot = resolve(__dirname, '../../..');

if (process.env.INKFRAME_USER_DATA) {
  app.setPath('userData', process.env.INKFRAME_USER_DATA);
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

function startCore(): Promise<Handshake> {
  return new Promise((resolvePromise, reject) => {
    // 用系统 node 跑 core：better-sqlite3 是给系统 Node ABI 编译的。
    // Electron 自带的 Node ABI 不同，需要 @electron/rebuild，S0 不引入。
    const nodeBinary = process.env.INKFRAME_NODE ?? 'node';
    const child = spawn(nodeBinary, [serverEntry], {
      cwd: repoRoot,
      env: { ...process.env, INKFRAME_DATA_DIR: dataDir() },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    core = child;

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
    title: '墨构 INKFRAME',
    webPreferences: {
      preload: preloadEntry,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  windowRef = win;
  win.once('ready-to-show', () => win.show());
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
