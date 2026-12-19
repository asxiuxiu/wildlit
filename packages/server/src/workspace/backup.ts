import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import type { Db } from '@inkframe/db';
import { integrityCheck, openSqlite } from '@inkframe/db';
import { checkCoverage } from '@inkframe/core';
import { BACKUP_COUNTED, BACKUP_FORMAT_VERSION, BackupManifestSchema, type BackupManifest, type BackupSummary, type CreateBackupResponse, type RestoreCheck, type RestoreReport } from '@inkframe/shared';
import { HttpError } from '../http';
import { diag } from '../diagnostics';
import { openWorkspaceArchive, packWorkspace, ZipError } from './zip';

/**
 * 备份与隔离恢复（§2）。
 * 备份 = 单文件 zip：manifest.json + workspace.db（在线备份的副本）+ settings.json（白名单）。
 * 副本里显式清掉：源文件路径、视图状态、设置表（另存白名单）、搜索索引；密钥本来就不在库里（userData/secrets）。
 * 恢复只放进用户指定的新目录，不碰当前工作区；三项校验全过才写 restore.json 标记已恢复。
 */

export interface WorkspacePaths { dataDir: string; backupDir: string; restoreDir: string; version: string }

const DB_FILE = 'inkframe.db';
const SETTINGS_KEYS = { appearance: 'ui', defaultModelRef: 'defaultModelRef' } as const;

function stamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function countRows(db: Db): Record<string, number> {
  // 自动升级备份可能来自早于个人积累、构思的旧版本。
  const existing = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(item => item.name));
  return Object.fromEntries(BACKUP_COUNTED.filter(table => existing.has(table)).map((table) => [table, (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n]));
}

/** settings.json 白名单：外观与阅读（同一个 ui 键）、默认模型；其余设置不进备份 */
function settingsWhitelist(db: Db): Record<string, unknown> {
  const rows = db.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').all(SETTINGS_KEYS.appearance, SETTINGS_KEYS.defaultModelRef) as Array<{ key: string; value: string }>;
  const read = (key: string): unknown => {
    const raw = rows.find((row) => row.key === key)?.value;
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  };
  const ui = read(SETTINGS_KEYS.appearance) as { theme?: unknown; appearance?: unknown; typography?: unknown } | null;
  return { appearance: ui ? { theme: ui.theme ?? null, ...(typeof ui.appearance === 'object' && ui.appearance ? ui.appearance : {}) } : null, reading: ui?.typography ?? null, defaultModelRef: read(SETTINGS_KEYS.defaultModelRef) };
}

/** 备份文件名不可能带路径：只认 inkframe-backup-*.zip；自动备份带用途后缀（升级前、同步前） */
const BACKUP_NAME = /^inkframe-backup-\d{8}-\d{4}(?:-(?:pre-migrate-v\d+|pre-sync))?(?:-\d+)?\.zip$/;

export type BackupTag = 'pre-sync' | `pre-migrate-v${number}`;

/** 副本已在 tmp：清掉本机专属内容、打包成 zip */
function* packBackup(tmp: string, paths: WorkspacePaths, tag: BackupTag | undefined, started: number): Generator<void,CreateBackupResponse> {
  const copy = openSqlite(tmp);
  let manifest: BackupManifest;
  let settings: Record<string, unknown>;
  try {
    // 大工作区 VACUUM 的中间数据库不能留在内存中。
    copy.pragma('temp_store = FILE');
    settings = settingsWhitelist(copy);
    copy.exec(`
      UPDATE book SET source_path = NULL;
      DELETE FROM view_state;
      DELETE FROM settings;
      INSERT INTO block_fts(block_fts) VALUES('delete-all');
    `);
    manifest = { version: BACKUP_FORMAT_VERSION, createdAt: new Date().toISOString(), appVersion: paths.version, counts: countRows(copy) };
    copy.pragma('journal_mode = DELETE');
    copy.exec('VACUUM');
  } finally {
    copy.close();
  }
  // 在同一目录完成归档后再改名，磁盘不足或中断时不会出现可供恢复的半份备份。
  const archive = tmp + '.partial';
  yield* packWorkspace(archive,tmp,Buffer.from(JSON.stringify(manifest,null,2)),Buffer.from(JSON.stringify(settings,null,2)));
  const size = statSync(archive).size;
  const base = `inkframe-backup-${stamp()}${tag ? `-${tag}` : ''}`;
  let name = `${base}.zip`;
  for (let n = 2; existsSync(join(paths.backupDir, name)); n += 1) name = `${base}-${n}.zip`;
  const path = join(paths.backupDir, name);
  renameSync(archive,path);
  const ms = Math.round(performance.now() - started);
  diag(tag ? `backup.auto:${tag.startsWith('pre-migrate') ? 'migrate' : 'sync'}` : 'backup.create', { ms, count: size });
  if (tag) pruneAutoBackups(paths.backupDir, tag.startsWith('pre-migrate') ? 'pre-migrate' : 'pre-sync');
  return { name, path, size, createdAt: manifest.createdAt, counts: manifest.counts, ms };
}

function cleanupTmp(tmp: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal', '.partial']) rmSync(`${tmp}${suffix}`, { force: true });
}

/** 自动备份只留最近 5 份，用户手动做的备份不动 */
function pruneAutoBackups(dir: string, kind: 'pre-migrate' | 'pre-sync'): void {
  const files = readdirSync(dir).filter((name) => BACKUP_NAME.test(name) && name.includes(`-${kind}`)).sort().reverse();
  for (const name of files.slice(5)) rmSync(join(dir, name), { force: true });
}

export async function createBackup(db: Db, paths: WorkspacePaths, tag?: BackupTag): Promise<CreateBackupResponse> {
  const started = performance.now();
  mkdirSync(paths.backupDir, { recursive: true });
  const tmp = join(paths.backupDir, `.tmp-${process.pid}-${randomUUID()}.db`);
  try {
    await db.backup(tmp);
    const steps = packBackup(tmp,paths,tag,started);
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
      await yieldTurn();
    }
  } catch (error) {
    diag('backup.create:ERROR', { ms: performance.now() - started });
    throw error;
  } finally {
    cleanupTmp(tmp);
  }
}

/** 同步版本：启动时迁移前、同步事务前用（VACUUM INTO 是一致快照） */
export function createBackupSync(db: Db, paths: WorkspacePaths, tag: BackupTag): CreateBackupResponse {
  const started = performance.now();
  mkdirSync(paths.backupDir, { recursive: true });
  const tmp = join(paths.backupDir, `.tmp-${process.pid}-${randomUUID()}.db`);
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    const steps = packBackup(tmp,paths,tag,started);
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
    }
  } catch (error) {
    diag('backup.create:ERROR', { ms: performance.now() - started });
    throw error;
  } finally {
    cleanupTmp(tmp);
  }
}

function readManifest(path: string): BackupManifest | null {
  try {
    const archive = openWorkspaceArchive(path);
    try {
      const parsed = BackupManifestSchema.safeParse(JSON.parse(archive.metadata('manifest.json')?.toString('utf8') ?? 'null'));
      return parsed.success ? parsed.data : null;
    } finally { archive.close(); }
  } catch {
    return null;
  }
}

/** 备份历史：备份目录里的 inkframe-backup-*.zip，新的在前 */
export function listBackups(paths: WorkspacePaths): BackupSummary[] {
  if (!existsSync(paths.backupDir)) return [];
  return readdirSync(paths.backupDir).filter((name) => BACKUP_NAME.test(name)).map((name) => {
    const path = join(paths.backupDir, name);
    const stat = statSync(path);
    const manifest = readManifest(path);
    return { name, path, size: stat.size, createdAt: manifest?.createdAt ?? stat.mtime.toISOString(), counts: manifest?.counts ?? null };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const inside = (child: string, parent: string): boolean => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

function resolveBackupFile(paths: WorkspacePaths, backup: string): string {
  if (BACKUP_NAME.test(backup)) return join(paths.backupDir, backup);
  if (!isAbsolute(backup) || !backup.toLowerCase().endsWith('.zip')) throw new HttpError(400, 'BACKUP_INVALID', '请选择一个 .zip 备份文件');
  return backup;
}

/** 恢复目标：必须是新目录或空目录，且不能是当前工作区或在它里面（恢复不得覆盖现有工作区） */
function resolveTarget(paths: WorkspacePaths, targetDir: string | undefined): string {
  const target = resolve(targetDir ?? join(paths.restoreDir, `inkframe-restore-${stamp()}`));
  if (inside(target, paths.dataDir) || inside(paths.dataDir, target)) throw new HttpError(400, 'RESTORE_TARGET', '不能恢复到当前工作区或它所在的目录：请选一个新的空目录');
  if (existsSync(target) && readdirSync(target).length > 0) throw new HttpError(400, 'RESTORE_TARGET', '目标目录不是空的：恢复只放进新的空目录，不覆盖已有文件');
  return target;
}

export async function restoreBackup(paths: WorkspacePaths, input: { backup: string; targetDir?: string }): Promise<RestoreReport> {
  const started = performance.now();
  const file = resolveBackupFile(paths, input.backup);
  if (!existsSync(file)) throw new HttpError(404, 'NOT_FOUND', '备份文件不存在');
  const targetDir = resolveTarget(paths, input.targetDir);
  const checks: RestoreCheck[] = [];
  let manifest: BackupManifest | null = null;
  const finish = (): RestoreReport => {
    const ok = checks.length === 4 && checks.every((check) => check.ok);
    const ms = Math.round(performance.now() - started);
    // 只有全部通过才标记已恢复；失败时解压出的内容留着供排查
    writeFileSync(join(targetDir, 'restore.json'), JSON.stringify({ status: ok ? 'restored' : 'failed', from: basename(file), at: new Date().toISOString(), checks }, null, 2));
    diag(ok ? 'restore.ok' : `restore.failed:${checks.find((check) => !check.ok)?.id ?? 'unknown'}`, { ms });
    return { ok, targetDir, checks, manifest, ms };
  };

  mkdirSync(targetDir, { recursive: true });
  let settings: Buffer | undefined;
  try {
    const archive = openWorkspaceArchive(file);
    try {
      const meta = archive.metadata('manifest.json');
      const parsed = BackupManifestSchema.safeParse(JSON.parse(meta?.toString('utf8') ?? 'null'));
      if (!meta || !parsed.success) throw new ZipError('缺少有效的 manifest.json');
      if (parsed.data.version > BACKUP_FORMAT_VERSION) throw new ZipError(`备份格式 v${parsed.data.version} 比当前应用新，请先升级应用`);
      manifest = parsed.data;
      settings = archive.metadata('settings.json');
      const output = join(targetDir,DB_FILE);
      const temp = output + '.partial';
      try {
        await archive.extract(temp);
        renameSync(temp,output);
      } finally { rmSync(temp,{ force:true }); }
      writeFileSync(join(targetDir,'manifest.json'),meta);
      if (settings) writeFileSync(join(targetDir,'settings.json'),settings);
      checks.push({ id:'unzip',label:'解压',ok:true,detail:`${archive.count} 个文件` });
    } finally { archive.close(); }
  } catch (error) {
    checks.push({ id: 'unzip', label: '解压', ok: false, detail: error instanceof Error ? error.message : String(error) });
    return finish();
  }

  let db: Db | null = null;
  try {
    db = openSqlite(join(targetDir, DB_FILE));
    const healthy = integrityCheck(db);
    checks.push({ id: 'integrity', label: '数据库完整性（PRAGMA integrity_check）', ok: healthy, detail: healthy ? 'ok' : '完整性检查未通过' });
    if (!healthy) return finish();

    const books = db.prepare('SELECT id, title FROM book').all() as Array<{ id: string; title: string }>;
    const broken: string[] = [];
    for (const book of books) {
      const chapters = (db.prepare('SELECT ordinal, title, start_block AS startBlock, end_block AS endBlock FROM chapter WHERE book_id = ? ORDER BY ordinal').all(book.id) as Array<{ ordinal: number; title: string; startBlock: number; endBlock: number }>);
      const blockIds = (db.prepare('SELECT id FROM block WHERE book_id = ? ORDER BY id').all(book.id) as Array<{ id: number }>).map((row) => row.id);
      if (checkCoverage(chapters, blockIds).length > 0) broken.push(book.title);
    }
    checks.push({ id: 'coverage', label: '章节覆盖正文（assertChapterCoverage）', ok: broken.length === 0, detail: broken.length === 0 ? `${books.length} 本书全部通过` : `未通过：${broken.join('、')}` });

    const actual = countRows(db);
    const mismatched = Object.entries(manifest.counts).filter(([table, count]) => actual[table] !== count).map(([table, count]) => `${table} ${actual[table] ?? '缺'} / ${count}`);
    checks.push({ id: 'counts', label: '计数与 manifest 一致', ok: mismatched.length === 0, detail: mismatched.length === 0 ? `${Object.keys(manifest.counts).length} 项一致` : `不一致：${mismatched.join('；')}` });

    if (checks.every((check) => check.ok)) {
      // 搜索索引不在备份里：恢复后重建；白名单设置写回
      const restored = db;
      restored.transaction(() => {
        rebuildSearchIndex(restored);
        applySettings(restored,settings);
      })();
    }
  } catch (error) {
    if (checks.length === 4) {
      checks[1] = { id:'integrity',label:'重建索引与恢复设置',ok:false,detail:'恢复未完成，请重新选择备份并检查磁盘空间。' };
    } else {
      const next = ([['integrity','数据库完整性'],['coverage','章节覆盖正文'],['counts','计数与 manifest 一致']] as const)[checks.length - 1]!;
      checks.push({ id:next[0],label:next[1],ok:false,detail:error instanceof Error ? error.message : String(error) });
    }
  } finally {
    db?.close();
  }
  return finish();
}

/** 重建全文索引：备份不含索引，恢复与「数据 · 重建索引」都走这里 */
export function rebuildSearchIndex(db: Db): number {
  const books = db.prepare('SELECT book_id AS id, text FROM content').all() as Array<{ id: string; text: string }>;
  const blocks = db.prepare('SELECT id, "offset" AS o, length AS l FROM block WHERE book_id = ? ORDER BY id');
  const insert = db.prepare('INSERT INTO block_fts (rowid, text) VALUES (?, ?)');
  let count = 0;
  db.transaction(() => {
    db.exec("INSERT INTO block_fts(block_fts) VALUES('delete-all')");
    for (const book of books) {
      for (const row of blocks.all(book.id) as Array<{ id: number; o: number; l: number }>) {
        insert.run(row.id, book.text.slice(row.o, row.o + row.l));
        count += 1;
      }
    }
  })();
  return count;
}

function applySettings(db: Db, raw: Buffer | undefined): void {
  if (!raw) return;
  const parsed = JSON.parse(raw.toString('utf8')) as {
    appearance?: Record<string, unknown> | null; reading?: unknown; defaultModelRef?: unknown;
  };
  const at = new Date().toISOString();
  const put = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
  if (parsed.appearance || parsed.reading) {
    const { theme, ...appearance } = parsed.appearance ?? {};
    put.run(SETTINGS_KEYS.appearance, JSON.stringify({ ...(theme ? { theme } : {}), ...(parsed.reading ? { typography: parsed.reading } : {}), ...(Object.keys(appearance).length ? { appearance } : {}) }), at);
  }
  if (parsed.defaultModelRef) put.run(SETTINGS_KEYS.defaultModelRef, JSON.stringify(parsed.defaultModelRef), at);
}
