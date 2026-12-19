import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { createRepos, integrityCheck, migrate, migrationPlan, openSqlite, type Db, type Repos } from '@inkframe/db';
import { ERROR_MESSAGES, type ErrorCode } from '@inkframe/shared';
import { createApp, serve } from './app';
import { InspectStore } from './inspectStore';
import type { AppContext } from './context';
import { failInterruptedRuns } from './agent/harness/run';
import { configureDiagnostics, diag } from './diagnostics';
import { Router } from './router';
import { registerRecoveryRoutes } from './routes/workspace';
import { listenLocal } from './listen';
import { devKeyForSource, ensureDevSources } from './devSources';
import { setDevKeyResolver } from './secrets';
import { retryMediaKeyCleanup } from './services/media';
import { createBackupSync } from './workspace/backup';
import { SyncService, type SyncOptions } from './sync/service';

const VERSION = process.env.INKFRAME_APP_VERSION ?? '0.1.0';

export function defaultDataDir(): string {
  if (process.env.INKFRAME_DATA_DIR) return process.env.INKFRAME_DATA_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'inkframe');
  }
  return join(homedir(), '.local', 'share', 'inkframe');
}

/** 备份、导出、恢复目录都在工作区外面：桌面应用传 userData 下的目录，独立运行时放在工作区旁边 */
export function workspaceDirs(dataDir: string): { backupDir: string; exportDir: string; restoreDir: string; diagFile: string } {
  const sibling = (suffix: string): string => join(dirname(dataDir), `${basename(dataDir)}-${suffix}`);
  return {
    backupDir: process.env.INKFRAME_BACKUP_DIR ?? sibling('backups'),
    exportDir: process.env.INKFRAME_EXPORT_DIR ?? sibling('exports'),
    restoreDir: process.env.INKFRAME_RESTORE_DIR ?? sibling('restored'),
    diagFile: process.env.INKFRAME_DIAG_FILE ?? sibling('diag.log'),
  };
}

/** 打不开、完整性检查失败，或数据版本比应用新：原文件不动，进入维护模式 */
export class WorkspaceCorruptError extends Error {
  constructor(message: string, readonly code: Extract<ErrorCode, 'WORKSPACE_CORRUPT' | 'WORKSPACE_TOO_NEW'> = 'WORKSPACE_CORRUPT') {
    super(message);
  }
}

/** 升级前备份失败：不迁移、不进维护模式，启动失败并说明原因 */
export class MigrationBackupError extends Error {}

function readDiagSetting(repos: Repos): boolean {
  try { return (JSON.parse(repos.settings.getAll()['ui'] ?? '{}') as { diagnostics?: boolean }).diagnostics !== false; } catch { return true; }
}

export function bootstrap(dataDir = defaultDataDir(), options: { sync?: SyncOptions } = {}): {
  ctx: AppContext;
  server: ReturnType<typeof createApp>;
  close: () => void;
} {
  const dirs = workspaceDirs(dataDir);
  const started = performance.now();
  let db: Db | undefined;
  try {
    db = openSqlite(join(dataDir, 'inkframe.db'));
    const plan = migrationPlan(db);
    if (plan.tooNew) {
      db.close();
      throw new WorkspaceCorruptError(`这个工作区的数据版本是 v${plan.current}，当前象外只认识到 v${plan.known}。它来自更新版本的象外，请升级后再打开；数据没有被改动。`, 'WORKSPACE_TOO_NEW');
    }
    if (plan.pending.length > 0 && plan.current > 0) {
      try {
        createBackupSync(db, { dataDir, backupDir: dirs.backupDir, restoreDir: dirs.restoreDir, version: VERSION }, `pre-migrate-v${plan.current}`);
      } catch (error) {
        // 备份不成就不迁移：数据库原样留着，修好磁盘空间或权限后重启即可
        db.close();
        throw new MigrationBackupError(`升级数据前的自动备份失败，没有执行升级：${(error as Error).message}`);
      }
    }
    migrate(db);
  } catch (error) {
    if (error instanceof WorkspaceCorruptError || error instanceof MigrationBackupError) throw error;
    // 打不开也要释放句柄：Windows 上不释放会锁住文件，用户没法自己挪走它
    try { db?.close(); } catch { /* 忽略 */ }
    const code = (error as { code?: string }).code;
    throw new WorkspaceCorruptError(code === 'SQLITE_NOTADB' || /not a database/i.test((error as Error).message) ? '数据库文件无法读取：它已经不是有效的数据库，可能被截断或覆盖' : `数据库无法打开（${code ?? 'SQLITE_ERROR'}）`);
  }
  const repos = createRepos(db);
  if (!integrityCheck(repos.db)) {
    repos.db.close();
    throw new WorkspaceCorruptError('数据库完整性检查（PRAGMA integrity_check）没有通过');
  }
  configureDiagnostics({ file: dirs.diagFile, enabled: readDiagSetting(repos) });
  // 上次本地服务的退出码由桌面应用在重启时传进来（偶发「本地服务已停止」时能看到退出码）
  const lastExit = process.env.INKFRAME_LAST_CORE_EXIT;
  if (lastExit && /^-?\d{1,6}$/.test(lastExit)) diag(`core.exit:${lastExit.replace('-', 'm')}`);
  diag('server.start', { ms: performance.now() - started, count: repos.books.list().length, v: VERSION });

  failInterruptedRuns(repos);
  void retryMediaKeyCleanup(repos);
  repos.practice.failPendingFeedback(JSON.stringify({ code: 'INTERRUPTED', message: '旧版反馈未完成，已保留当时的作答' }));
  repos.methods.failPendingDrafts(JSON.stringify({ code: 'INTERRUPTED', message: '上次生成建议时应用退出了，可以重新请 AI 建议' }));

  const token = process.env.INKFRAME_TOKEN ?? randomBytes(24).toString('hex');
  const inspect = new InspectStore();
  const ctx: AppContext = {
    repos,
    inspect,
    chapterChars: new Map(),
    dataDir,
    backupDir: dirs.backupDir,
    exportDir: dirs.exportDir,
    restoreDir: dirs.restoreDir,
    token,
    version: VERSION,
  };

  // 本机模型配置：有密钥的预设自动变成来源，密钥在请求时按来源回查配置文件
  setDevKeyResolver((sourceId) => {
    const source = repos.sources.get(sourceId);
    return source ? devKeyForSource(dataDir, source) : undefined;
  });
  const imported = ensureDevSources(repos, dataDir);
  if (imported.imported.length > 0) diag('model.import', { count: imported.imported.length });

  ctx.sync = new SyncService(ctx, { dataDir, backupDir: dirs.backupDir, restoreDir: dirs.restoreDir, version: VERSION }, options.sync);
  ctx.sync.start();

  const server = createApp(ctx);

  return {
    ctx,
    server,
    close: () => {
      ctx.sync?.stop();
      inspect.dispose();
      server.close();
      repos.db.close();
    },
  };
}

/**
 * 维护模式：数据库损坏时只提供工作区状态、备份列表与「恢复到新目录」，不打开、不修改、不清空原数据库。
 */
export function bootstrapMaintenance(dataDir: string, problem: string, code: WorkspaceCorruptError['code'] = 'WORKSPACE_CORRUPT'): { server: Server; token: string } {
  const dirs = workspaceDirs(dataDir);
  configureDiagnostics({ file: dirs.diagFile, enabled: true });
  diag(`server.start:${code}`, { v: VERSION });
  const token = process.env.INKFRAME_TOKEN ?? randomBytes(24).toString('hex');
  const ctx = { dataDir, backupDir: dirs.backupDir, exportDir: dirs.exportDir, restoreDir: dirs.restoreDir, version: VERSION, token };
  const router = new Router();
  registerRecoveryRoutes(router, ctx, { code, message: problem || ERROR_MESSAGES[code] });
  return { server: serve(ctx, router, () => ({ ok: false, state: 'corrupt', version: VERSION })), token };
}

/** 握手行：桌面应用读这一行拿端口与令牌。端口避开 fetch 禁用的端口，否则渲染层连不上 */
function listen(server: Server, token: string, extra: Record<string, unknown> = {}): void {
  void listenLocal(server).then((port) => {
    process.stdout.write(`${JSON.stringify({ port, token, pid: process.pid, version: VERSION, ...extra })}\n`);
  }).catch((error: Error) => {
    console.error('[inkframe] 无法监听本地端口：', error.message);
    process.exit(1);
  });
}

function main(): void {
  const dataDir = defaultDataDir();
  let bootstrapped: ReturnType<typeof bootstrap>;
  try {
    bootstrapped = bootstrap(dataDir);
  } catch (error) {
    if (error instanceof WorkspaceCorruptError) {
      console.error(`[inkframe] 工作区无法打开（${error.code}），进入维护模式：`, error.message);
      const maintenance = bootstrapMaintenance(dataDir, error.message, error.code);
      listen(maintenance.server, maintenance.token, { state: 'corrupt' });
      const stop = (): void => { maintenance.server.close(); process.exit(0); };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return;
    }
    console.error('[inkframe] 启动失败：', (error as Error).message);
    process.exitCode = 1;
    return;
  }

  const { ctx, server, close } = bootstrapped;
  listen(server, ctx.token);

  const shutdown = (): void => {
    close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main();
}
