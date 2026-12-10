import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DiagnosticsToggleSchema, ExportRequestSchema, ImportRequestSchema, RestoreRequestSchema, type DiagnosticsSummary, type WorkspaceStatus } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { DIAG_FIELDS, DIAG_LIMIT, diag, diagEvents, diagnosticsEnabled } from '../diagnostics';
import { updateSettings } from '../services/library';
import { getRecords } from '../services/records';
import { createBackup, listBackups, rebuildSearchIndex, restoreBackup, type WorkspacePaths } from '../workspace/backup';
import { importExport, writeExport } from '../workspace/exporter';

export function workspacePaths(ctx: Pick<AppContext, 'dataDir' | 'backupDir' | 'restoreDir' | 'version'>): WorkspacePaths {
  return { dataDir: ctx.dataDir, backupDir: ctx.backupDir, restoreDir: ctx.restoreDir, version: ctx.version };
}

export function workspaceStatus(ctx: Pick<AppContext, 'dataDir' | 'backupDir' | 'restoreDir' | 'exportDir' | 'version'>, problem: WorkspaceStatus['problem'] = null): WorkspaceStatus {
  const db = join(ctx.dataDir, 'inkframe.db');
  return {
    state: problem ? 'corrupt' : 'ok', dataDir: ctx.dataDir, backupDir: ctx.backupDir, exportDir: ctx.exportDir, restoreDir: ctx.restoreDir,
    dbBytes: existsSync(db) ? statSync(db).size : 0, version: ctx.version, problem,
  };
}

function stamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function diagnosticsSummary(): DiagnosticsSummary {
  const events = diagEvents();
  const counts = new Map<string, number>();
  for (const event of events) counts.set(event.code, (counts.get(event.code) ?? 0) + 1);
  return { enabled: diagnosticsEnabled(), count: events.length, limit: DIAG_LIMIT, codes: [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count), fields: [...DIAG_FIELDS] };
}

/** 导出诊断：用户手动点了才生成文件；内容只有事件、码、耗时、计数、版本号 */
export function exportDiagnostics(exportDir: string): { name: string; path: string; count: number } {
  mkdirSync(exportDir, { recursive: true });
  const events = diagEvents();
  const name = `inkframe-diag-${stamp()}.jsonl`;
  const path = join(exportDir, name);
  writeFileSync(path, events.map((event) => JSON.stringify(event)).join('\n') + (events.length ? '\n' : ''));
  return { name, path, count: events.length };
}

/** 备份与恢复在数据库损坏的维护模式下也要能用，所以两边共用这几个处理函数 */
export function registerRecoveryRoutes(router: Router, ctx: Pick<AppContext, 'dataDir' | 'backupDir' | 'restoreDir' | 'exportDir' | 'version'>, problem: WorkspaceStatus['problem']): void {
  router.get('/v1/workspace', () => workspaceStatus(ctx, problem));
  router.get('/v1/backups', () => listBackups(workspacePaths(ctx)));
  router.post('/v1/restore', (request) => {
    const parsed = RestoreRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('恢复参数不合法', parsed.error.issues);
    return restoreBackup(workspacePaths(ctx), { backup: parsed.data.backup, ...(parsed.data.targetDir ? { targetDir: parsed.data.targetDir } : {}) });
  });
}

export function registerWorkspaceRoutes(router: Router, ctx: AppContext): void {
  registerRecoveryRoutes(router, ctx, null);

  router.post('/v1/backup', () => createBackup(ctx.repos.db, workspacePaths(ctx)));

  router.post('/v1/export', (request) => {
    const parsed = ExportRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('导出参数不合法', parsed.error.issues);
    return writeExport(ctx.repos.db, { format: parsed.data.format, ...(parsed.data.bookId ? { bookId: parsed.data.bookId } : {}), exportDir: ctx.exportDir, appVersion: ctx.version });
  });

  router.post('/v1/import', (request) => {
    const parsed = ImportRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('导入参数不合法', parsed.error.issues);
    return importExport(ctx.repos.db, parsed.data.path, (bookIds) => {
      rebuildSearchIndex(ctx.repos.db);
      for (const bookId of bookIds) { ctx.repos.search.invalidate(bookId); ctx.chapterChars.delete(bookId); }
    });
  });

  router.get('/v1/diagnostics', () => diagnosticsSummary());

  router.put('/v1/diagnostics', (request) => {
    const parsed = DiagnosticsToggleSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('需要 enabled');
    updateSettings(ctx, { diagnostics: parsed.data.enabled });
    return diagnosticsSummary();
  });

  router.post('/v1/diagnostics/export', () => exportDiagnostics(ctx.exportDir));

  // 缓存清理：未确认的导入解析、章节字数与检索缓存、WAL 收尾；不动任何用户数据
  router.post('/v1/maintenance/clear-cache', () => {
    const started = performance.now();
    const count = ctx.inspect.size() + ctx.chapterChars.size;
    ctx.inspect.clear();
    ctx.chapterChars.clear();
    for (const book of ctx.repos.books.list()) ctx.repos.search.invalidate(book.id);
    ctx.repos.db.pragma('wal_checkpoint(TRUNCATE)');
    const ms = Math.round(performance.now() - started);
    diag('maintenance.clear_cache', { ms, count });
    return { ok: true, ms, count };
  });

  router.post('/v1/maintenance/reindex', () => {
    const started = performance.now();
    const count = rebuildSearchIndex(ctx.repos.db);
    for (const book of ctx.repos.books.list()) ctx.repos.search.invalidate(book.id);
    const ms = Math.round(performance.now() - started);
    diag('maintenance.reindex', { ms, count });
    return { ok: true, ms, count };
  });

  router.get('/v1/records', () => getRecords(ctx.repos));
}
