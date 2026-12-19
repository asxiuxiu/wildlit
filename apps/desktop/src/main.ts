import { spawn, type ChildProcess } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { app, BrowserWindow, dialog, ipcMain, net, safeStorage, shell } from 'electron';
import { registerUpdates } from './updates';
import { desktopRelease } from './release';
import { savedNewsPage } from './news';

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
  /** 密文在但解不开（例如系统密钥丢了）：界面标出要重新填写 */
  unreadable?: boolean;
  error?: string;
}

const localDev = !app.isPackaged && process.env.INKFRAME_DEV === '1';
const debugDev = localDev && process.env.INKFRAME_DEBUG === '1';
if (localDev && process.connected) process.once('disconnect', () => app.quit());

const repoRoot = resolve(__dirname, '../../..');
const icon = join(app.isPackaged ? process.resourcesPath : join(__dirname, '../assets'),
  process.platform === 'win32' ? 'inkframe.ico' : 'inkframe.png');
if (process.platform === 'win32') app.setAppUserModelId('io.github.asxiuxiu.inkframe');

// 在更改运行时显示名称前锁定原有配置目录，避免切断升级用户的书库和密钥。
app.setPath('userData', process.env.INKFRAME_USER_DATA ?? app.getPath('userData'));
app.setName('象外 WILDLIT');

/**
 * 只给 e2e 用：每个用例都是全新的 profile，首次保存 Key 要等系统主密钥落盘（约 10 秒，见 waitForKeyOnDisk）。
 * Playwright 的 globalSetup 先准备一份已有主密钥的 Local State（DPAPI 只认 Windows 用户，不认目录），这里复制进新 profile。
 */
const seededLocalState = process.env.INKFRAME_E2E_LOCAL_STATE;
if (seededLocalState && existsSync(seededLocalState)) {
  const target = join(app.getPath('userData'), 'Local State');
  if (!existsSync(target)) {
    mkdirSync(app.getPath('userData'), { recursive: true });
    copyFileSync(seededLocalState, target);
  }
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
const serverRoot = app.isPackaged ? join(process.resourcesPath, 'core') : join(repoRoot, 'packages', 'server');
const serverEntry = join(serverRoot, 'dist', 'main.js');
const rendererEntry = join(repoRoot, 'apps', 'renderer', 'dist', 'index.html');
const preloadEntry = join(__dirname, 'preload.js');

let core: ChildProcess | null = null;
let handshake: Handshake | null = null;
let stopping = false;
let windowRef: BrowserWindow | null = null;
/** 上一个本地服务的退出码：重启时传给新服务记进诊断日志 */
let lastCoreExit: number | null = null;

/** 用户切换过的工作区（例如从备份恢复到新目录后）记在 userData/workspace.json，优先于默认目录 */
function workspaceFile(): string {
  return join(app.getPath('userData'), 'workspace.json');
}

function dataDir(): string {
  try {
    const chosen = (JSON.parse(readFileSync(workspaceFile(), 'utf8')) as { dataDir?: string }).dataDir;
    if (chosen && existsSync(chosen)) return chosen;
  } catch {
    // 没切换过
  }
  return process.env.INKFRAME_DATA_DIR ?? join(app.getPath('userData'), 'data');
}

/** 备份、导出、恢复、诊断都在 userData 下、工作区之外：删掉工作区后备份还在 */
function sideDirs(): Record<string, string> {
  const base = app.getPath('userData');
  return {
    INKFRAME_BACKUP_DIR: join(base, 'backups'),
    INKFRAME_EXPORT_DIR: join(base, 'exports'),
    INKFRAME_RESTORE_DIR: join(base, 'restored'),
    INKFRAME_DIAG_FILE: join(base, 'diag.log'),
  };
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

/**
 * Windows 上 safeStorage 的主密钥存在 userData/Local State 里，由 Chromium 在约 10 秒后才写盘；
 * 这之前进程被强杀，下次启动会生成另一把主密钥，已保存的 API Key 全部解不开（已复现确认）。
 * 所以：启动时先用一次 safeStorage 让主密钥尽早生成并落盘；保存密钥后，等 Local State 里确实有主密钥再回复「已保存」。
 * macOS（钥匙串）与 Linux 不依赖这个文件，直接放行。
 */
function localStateHasKey(): boolean {
  if (process.platform !== 'win32') return true;
  try {
    return readFileSync(join(app.getPath('userData'), 'Local State'), 'utf8').includes('"encrypted_key"');
  } catch {
    return false;
  }
}

async function waitForKeyOnDisk(timeoutMs = 20_000): Promise<boolean> {
  const started = Date.now();
  while (!localStateHasKey()) {
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  return true;
}

function warmSecretKey(): void {
  try {
    if (safeStorage.isEncryptionAvailable() && !localStateHasKey()) safeStorage.encryptString('warm');
  } catch {
    // 安全存储不可用时由保存密钥的请求报告
  }
}

async function handleSecret(request: SecretRequest): Promise<SecretResponse> {
  const base: SecretResponse = {
    kind: 'secret',
    id: request.id,
    ok: false,
    available: safeStorage.isEncryptionAvailable(),
  };
  if (!base.available && request.op !== 'delete') {
    return { ...base, error: 'safeStorage unavailable' };
  }
  try {
    const file = secretPath(request.sourceId);
    if (request.op === 'encrypt') {
      const plaintext = request.plaintext ?? '';
      mkdirSync(secretsDir(), { recursive: true });
      const encrypted = safeStorage.encryptString(JSON.stringify({ apiKey: plaintext }));
      if (!(await waitForKeyOnDisk())) return { ...base, error: 'system key not persisted' };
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
      try {
        const parsed = JSON.parse(safeStorage.decryptString(readFileSync(file))) as { apiKey?: string };
        return { ...base, ok: true, maskedKey: maskKey(parsed.apiKey ?? '') };
      } catch {
        return { ...base, ok: true, maskedKey: null, unreadable: true };
      }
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
    // 安装包内的 Node 与 better-sqlite3 使用相同的 ABI。
    const nodeBinary = app.isPackaged
      ? join(process.resourcesPath, process.platform === 'win32' ? 'node.exe' : 'node')
      : process.env.INKFRAME_NODE ?? 'node';
    const args = debugDev ? ['--inspect=127.0.0.1:9230', serverEntry] : [serverEntry];
    const child = spawn(nodeBinary, args, {
      cwd: serverRoot,
      windowsHide: true,
      env: { ...process.env, INKFRAME_DATA_DIR: dataDir(), ...(app.isPackaged ? { INKFRAME_APP_VERSION: app.getVersion() } : {}), ...sideDirs(), ...(lastCoreExit === null ? {} : { INKFRAME_LAST_CORE_EXIT: String(lastCoreExit) }) },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    console.info(`[startup] core=${nodeBinary}`);
    core = child;

    child.on('message', (message) => {
      const request = message as SecretRequest;
      if (request?.kind !== 'secret') return;
      void handleSecret(request).then((response) => {
        try {
          child.send(response);
        } catch {
          // core 已经退出
        }
      });
    });

    let buffer = '';
    let settled = false;
    // 升级前的整库备份和完整性检查要读到影像数据。小库仍沿用原来的等待时间。
    let dbBytes = 0;
    try { dbBytes = statSync(join(dataDir(), 'inkframe.db')).size; } catch { /* 新库或路径异常由本地服务处理 */ }
    const seconds = 20 + Math.min(3600, Math.floor(dbBytes / (16 * 1024 * 1024)));
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`本地服务启动超时（${seconds} s）`));
    }, seconds * 1000);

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
      if (!stopping) lastCoreExit = code ?? -1;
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

// Keep native window controls, snapping and the system menu on Windows.
function titleOverlay(light: boolean) {
  return { height: 38, color: light ? '#f3f3f2' : '#191919', symbolColor: light ? '#202120' : '#f2f2f0' };
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    icon,
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#191919',
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: titleOverlay(false) } : {}),
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 } } : {}),
    show: false,
    autoHideMenuBar: true,
    ...(background ? { x: -10000, y: -10000, skipTaskbar: true, focusable: true } : {}),
    title: '象外 WILDLIT',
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

  if (localDev) {
    win.on('page-title-updated', (event) => event.preventDefault());
    win.setTitle('象外 WILDLIT · 本地开发');
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') {
        event.preventDefault();
        win.webContents.toggleDevTools();
      }
    });
  }
  const devUrl = !app.isPackaged && process.env.INKFRAME_RENDERER_URL;
  if (devUrl) await win.loadURL(devUrl);
  else await win.loadFile(rendererEntry);
  if (debugDev) win.webContents.openDevTools({ mode: 'detach' });
}

ipcMain.on('inkframe:title-theme', (event, theme: unknown) => {
  if (process.platform !== 'win32' || windowRef?.webContents !== event.sender) return;
  if (theme === 'dark' || theme === 'light') windowRef.setTitleBarOverlay(titleOverlay(theme === 'light'));
});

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

/** 切换到恢复出来的工作区：只接受带 restore.json 且标记为 restored 的目录，原工作区不动 */
ipcMain.handle('inkframe:switch-workspace', async (_event, target: unknown) => {
  if (typeof target !== 'string' || !existsSync(join(target, 'inkframe.db'))) return { ok: false, message: '这个目录里没有工作区数据库' };
  try {
    const marker = JSON.parse(readFileSync(join(target, 'restore.json'), 'utf8')) as { status?: string };
    if (marker.status !== 'restored') return { ok: false, message: '这个目录没有通过恢复校验' };
  } catch {
    return { ok: false, message: '这个目录不是恢复出来的工作区' };
  }
  writeFileSync(workspaceFile(), JSON.stringify({ dataDir: target, switchedAt: new Date().toISOString() }));
  stopCore();
  try {
    await startCore();
    windowRef?.reload();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
});

ipcMain.handle('inkframe:model-skill', () => {
  const path = join(app.isPackaged ? process.resourcesPath : repoRoot, 'skills', 'inkframe-model-config', 'SKILL.md');
  const data = resolve(dataDir());
  const config = process.env.INKFRAME_CONFIG_DIR?.trim();
  return { path: existsSync(path) ? path : null, configDir: config ? resolve(config) : basename(data) === 'data' ? dirname(data) : data };
});

/** 在文件夹中显示：只对备份、导出、恢复目录里的文件有效 */
ipcMain.handle('inkframe:show-item', (_event, target: unknown) => {
  if (typeof target !== 'string') return false;
  const allowed = Object.values(sideDirs()).map((dir) => resolve(dir));
  const full = resolve(target);
  if (!allowed.some((dir) => full === dir || full.startsWith(`${dir}\\`) || full.startsWith(`${dir}/`))) return false;
  shell.showItemInFolder(full);
  return true;
});

// 仅在用户主动检查时联网。下载和安装留给系统浏览器与安装向导。
ipcMain.handle('inkframe:check-update', async () => {
  const response = await net.fetch('https://api.github.com/repos/asxiuxiu/inkframe/releases/latest', {
    signal: AbortSignal.timeout(8000), cache: 'no-store', credentials: 'omit',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('无法读取版本信息');
  return desktopRelease(await response.json(), process.platform, process.arch);
});

// 只打开 GitHub 的页面（同步授权、新建仓库、授权更多仓库），其他地址一律拒绝
ipcMain.handle('inkframe:open-external', async (_event, target: unknown) => {
  if (typeof target !== 'string') return false;
  let url: URL;
  try { url = new URL(target); } catch { return false; }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com') return false;
  await shell.openExternal(url.toString());
  return true;
});

ipcMain.handle('inkframe:open-news', async (event, target: unknown, topic: unknown, turn: unknown) => {
  const session = handshake;
  if (!session || windowRef?.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) return false;
  const url = await savedNewsPage(session,target,topic,turn);
  if (!url || handshake !== session) return false;
  return shell.openExternal(url).then(() => true, () => false);
});

ipcMain.handle('inkframe:pick-backup', async () => {
  const result = await dialog.showOpenDialog({ title: '选择备份文件', properties: ['openFile'], filters: [{ name: '象外备份', extensions: ['zip'] }], defaultPath: sideDirs().INKFRAME_BACKUP_DIR });
  return result.canceled ? null : result.filePaths[0] ?? null;
});

ipcMain.handle('inkframe:pick-import', async () => {
  const result = await dialog.showOpenDialog({ title: '选择导出的 JSON', properties: ['openFile'], filters: [{ name: '象外导出', extensions: ['json'] }], defaultPath: sideDirs().INKFRAME_EXPORT_DIR });
  return result.canceled ? null : result.filePaths[0] ?? null;
});

ipcMain.on('inkframe:quit', () => {
  app.quit();
});

app.whenReady().then(async () => {
  console.info(`[startup] ready packaged=${app.isPackaged} platform=${process.platform}/${process.arch}`);
  if (process.platform === 'darwin' && !background) app.dock.setIcon(icon);
  warmSecretKey();
  // e2e 的 globalSetup：只生成并落盘系统主密钥，然后退出
  if (process.env.INKFRAME_WARM_SECRETS_ONLY === '1') {
    await waitForKeyOnDisk(30_000);
    app.quit();
    return;
  }
  try {
    await startCore();
  } catch (error) {
    console.error('[startup] core failed', error);
    await dialog.showMessageBox({
      type: 'error',
      message: '本地服务启动失败',
      detail: `${(error as Error).message}\n\n${app.isPackaged ? '请查看本机诊断日志。' : '请确认已安装 Node 22 或更高版本并完成 pnpm build。'}`,
    });
    app.quit();
    return;
  }
  registerUpdates(async () => {
    const session = handshake;
    if (!session) throw new Error('工作区不可用');
    const response = await fetch(`http://127.0.0.1:${session.port}/v1/backup`, {
      method: 'POST', headers: { 'X-Inkframe-Token': session.token, 'Content-Type': 'application/json' }, redirect: 'error',
    });
    if (!response.ok || handshake !== session) throw new Error('备份失败');
    await response.json();
  });
  await createWindow();
  console.info('[startup] window created');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}).catch((error) => {
  console.error('[startup] fatal', error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (localDev || process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  stopCore();
});
