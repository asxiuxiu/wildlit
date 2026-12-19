import { randomBytes, randomUUID } from 'node:crypto';
import { release } from 'node:os';
import { knownSchemaVersion } from '@inkframe/db';
import { SYNC_FORMAT_VERSION, type ErrorCode, type SyncIssue, type SyncRepoRef, type SyncState } from '@inkframe/shared';
import type { AppContext } from '../context';
import { removeBook } from '../services/library';
import { createBackupSync, type WorkspacePaths } from '../workspace/backup';
import { diag } from '../diagnostics';
import { decryptFile, encryptFile, keyId, SyncCryptoError, type KeyFile } from './crypto';
import { GitHubError, type GitHubClient } from './github';
import { mergeRows, rowHash, type BaseHashes, type TableRows } from './merge';
import { reconcileTopicMemory } from './topicConflict';
import { FOREIGN_KEYS, layoutHash, materializeBook, readScope, readSource, writeScope, type BookLinks, type LensDef, type SourceData } from './snapshot';
import type { SyncStore } from './store';

/** 仓库布局（SYNC.md 第三节） */
export const PATHS = {
  readme: 'README.md',
  key: 'inkframe-sync.json',
  manifest: 'manifest.enc',
  global: 'global.enc',
  data: (key: string) => `books/${key}/data.enc`,
  source: (key: string) => `books/${key}/source.enc`,
  device: (id: string) => `devices/${id}.enc`,
} as const;

export const README = '# 象外 WILDLIT 同步仓库\n\n这个仓库保存象外的多设备同步数据。除本说明和 `inkframe-sync.json`（密钥包装信息，不含明文密钥）外，所有文件都经过加密。\n\n请不要手动修改、移动或删除这里的文件。\n';

/** 加密后超过这个大小的原文不上传（GitHub 单文件上限 100MB） */
const SOURCE_LIMIT = 90 * 1024 * 1024;
const DEVICE_REFRESH_MS = 6 * 3600_000;
const COMPACT_CHECK_EVERY = 25;
const COMPACT_ABOVE = 200;

export interface ManifestEntry {
  sha256: string;
  title: string;
  chars: number;
  hasSource: boolean;
  layout: string | null;
  deleted: { at: string; by: string } | null;
  updatedAt: string;
}
export interface Manifest { format: number; schema: number; rev: number; books: Record<string, ManifestEntry> }
interface DataDoc { format: number; schema: number; rev: number; writer: string; at: string; tables: TableRows; lenses: Record<string, LensDef> }
interface SourceDoc extends SourceData { format: number; schema: number }
export interface DeviceDoc { format: number; schema: number; id: string; name: string; os: string; appVersion: string; lastSyncAt: string | null }

/** 让整轮同步停下来的情况：状态与错误码由服务层展示 */
export class SyncHalt extends Error {
  constructor(readonly state: SyncState, readonly code: ErrorCode, message: string) {
    super(message);
  }
}

export interface RemoteView { head: { commit: string; tree: string } | null; files: Map<string, string> }

/** 云端：读树、按 blob sha 缓存解密结果、一次提交写多个文件 */
export class Remote {
  private readonly cache = new Map<string, unknown>();

  constructor(readonly gh: GitHubClient, readonly repo: SyncRepoRef, public dek: Buffer | null) {}

  async view(): Promise<RemoteView> {
    const head = await this.gh.head(this.repo.fullName, this.repo.branch);
    if (!head) return { head: null, files: new Map() };
    const entries = await this.gh.tree(this.repo.fullName, head.tree);
    return { head, files: new Map(entries.map((entry) => [entry.path, entry.sha])) };
  }

  async raw(sha: string): Promise<Buffer> {
    return this.gh.blob(this.repo.fullName, sha);
  }

  async keyFile(view: RemoteView): Promise<KeyFile | null> {
    const sha = view.files.get(PATHS.key);
    if (!sha) return null;
    try { return JSON.parse((await this.raw(sha)).toString('utf8')) as KeyFile; } catch { throw new SyncHalt('error', 'SYNC_DECRYPT', '仓库里的 inkframe-sync.json 已损坏'); }
  }

  async doc<T>(path: string, sha: string, dek = this.dek): Promise<T> {
    if (!dek) throw new SyncHalt('needs_passphrase', 'SYNC_KEY_CHANGED', '还没有输入同步口令');
    const cacheKey = `${sha}:${keyId(dek)}`;
    if (this.cache.has(cacheKey)) return structuredClone(this.cache.get(cacheKey)) as T;
    const parsed = JSON.parse(decryptFile(dek, path, await this.raw(sha)).toString('utf8')) as T;
    if (this.cache.size > 64) this.cache.clear();
    this.cache.set(cacheKey, parsed);
    return structuredClone(parsed);
  }

  encrypt(path: string, value: unknown, dek = this.dek): Buffer {
    if (!dek) throw new SyncHalt('needs_passphrase', 'SYNC_KEY_CHANGED', '还没有输入同步口令');
    return encryptFile(dek, path, Buffer.from(JSON.stringify(value), 'utf8'));
  }

  /** 一次提交：changes 里 null 表示删除；replace=true 时新树只含 changes（重置云端） */
  async commit(view: RemoteView, changes: Record<string, Buffer | null>, message: string, replace = false): Promise<{ commit: string; tree: string; shas: Record<string, string> }> {
    const { fullName, branch } = this.repo;
    if (!view.head) throw new SyncHalt('error', 'SYNC_REPO_ACCESS', '仓库还没有初始化');
    const shas: Record<string, string> = {};
    const entries: Record<string, string | null> = {};
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) {
        if (!replace && view.files.has(path)) entries[path] = null;
        continue;
      }
      shas[path] = await this.gh.createBlob(fullName, content);
      entries[path] = shas[path]!;
    }
    const tree = await this.gh.createTree(fullName, replace ? null : view.head.tree, entries);
    const commit = await this.gh.createCommit(fullName, message, tree, [view.head.commit]);
    await this.gh.updateRef(fullName, branch, commit);
    return { commit, tree, shas };
  }
}

export function checkVersion(doc: { format?: number; schema?: number }, what: string): void {
  if ((doc.format ?? 1) > SYNC_FORMAT_VERSION || (doc.schema ?? 0) > knownSchemaVersion()) {
    throw new SyncHalt('upgrade_required', 'SYNC_UPGRADE', `${what}来自更新版本的象外，升级后继续同步`);
  }
}

export const emptyManifest = (): Manifest => ({ format: SYNC_FORMAT_VERSION, schema: knownSchemaVersion(), rev: 0, books: {} });

export interface RoundEnv {
  ctx: AppContext;
  store: SyncStore;
  remote: Remote;
  deviceId: string;
  deviceName: string;
  uploadSource: boolean;
  backupPaths: WorkspacePaths;
  /** 分段冲突选了「以本机为准」的同步键：本轮用本机覆盖云端 */
  forceLocal: Set<string>;
}

export interface RoundResult { pushed: number; pulled: number; conflicts: number; issues: SyncIssue[]; files: number; skipped: number }

const newKey = (): string => randomBytes(8).toString('hex');

function hashes(tables: TableRows, held: Set<string>): BaseHashes {
  const out: BaseHashes = {};
  for (const [table, rows] of Object.entries(tables)) {
    const target: Record<string, string> = (out[table] = {});
    for (const [key, row] of Object.entries(rows)) target[key] = `${held.has(`${table}\u0000${key}`) ? '!' : ''}${rowHash(row)}`;
  }
  return out;
}

const hasHeld = (base: BaseHashes): boolean => Object.values(base).some((rows) => Object.values(rows).some((hash) => hash.startsWith('!')));

/** 本机与基线不同的行数（新增、修改、删除） */
function localDiff(base: BaseHashes, tables: TableRows): number {
  let count = 0;
  for (const table of new Set([...Object.keys(base), ...Object.keys(tables)])) {
    const rows = tables[table] ?? {};
    const before = base[table] ?? {};
    for (const key of new Set([...Object.keys(rows), ...Object.keys(before)])) {
      const hash = before[key];
      if (hash?.startsWith('!') && !rows[key]) continue;
      if ((rows[key] ? rowHash(rows[key]) : undefined) !== hash?.replace(/^!/, '')) count += 1;
    }
  }
  return count;
}

function bookBusy(env: RoundEnv, bookId: string | null): boolean {
  const db = env.ctx.repos.db;
  const exerciseCond = bookId ? 'e.book_id = ?' : 'e.book_id IS NULL';
  const args = bookId ? [bookId] : [];
  const feedback = db.prepare(`SELECT 1 FROM feedback f JOIN attempt a ON a.id = f.attempt_id JOIN exercise e ON e.id = a.exercise_id WHERE ${exerciseCond} AND f.status = 'pending' LIMIT 1`).get(...args);
  if (feedback) return true;
  if (!bookId) return false;
  return Boolean(db.prepare("SELECT 1 FROM run WHERE book_id = ? AND status IN ('queued', 'running', 'awaiting_scope') LIMIT 1").get(bookId));
}

function linksOf(env: RoundEnv): BookLinks {
  const toKey = new Map<string, string>();
  const toLocal = new Map<string, string>();
  for (const row of env.store.books()) {
    if (!row.bookId) continue;
    toKey.set(row.bookId, row.syncKey);
    toLocal.set(row.syncKey, row.bookId);
  }
  return { toKey, toLocal };
}

const layoutMemo = new Map<string, string>();
function localLayout(env: RoundEnv, bookId: string): string {
  const cached = layoutMemo.get(bookId);
  if (cached) return cached;
  const hash = layoutHash(env.ctx.repos.db, bookId);
  layoutMemo.set(bookId, hash);
  return hash;
}

/** 一轮同步：推送被拒（别的设备先推了）就重新拉取再合并，最多 3 次 */
export async function runRound(env: RoundEnv): Promise<RoundResult> {
  const state = { backedUp: false };
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await attemptRound(env, state);
    } catch (error) {
      if (error instanceof GitHubError && error.kind === 'conflict' && attempt < 3) {
        diag('sync.retry', { count: attempt });
        continue;
      }
      throw error;
    }
  }
}

async function attemptRound(env: RoundEnv, state: { backedUp: boolean }): Promise<RoundResult> {
  const { ctx, store, remote } = env;
  const db = ctx.repos.db;
  const view = await remote.view();
  if (!view.head) throw new SyncHalt('error', 'SYNC_REPO_ACCESS', '同步仓库是空的：象外的数据可能被手动删除了，可以在设置里重置云端数据');
  const keyFile = await remote.keyFile(view);
  if (!keyFile) throw new SyncHalt('error', 'SYNC_DECRYPT', '仓库里没有 inkframe-sync.json：象外的数据可能被手动删除了，可以在设置里重置云端数据');
  checkVersion(keyFile, '云端数据');
  if (!remote.dek || keyFile.keyId !== keyId(remote.dek)) throw new SyncHalt('needs_passphrase', 'SYNC_KEY_CHANGED', '同步口令已在其他设备更改，请输入新口令');

  const manifestSha = view.files.get(PATHS.manifest);
  const manifest = manifestSha ? await readOrHalt<Manifest>(remote, PATHS.manifest, manifestSha, '书目') : emptyManifest();
  checkVersion(manifest, '云端书目');
  const next: Manifest = structuredClone(manifest);
  const changes: Record<string, Buffer | null> = {};
  const afterPush: Array<(shas: Record<string, string>) => void> = [];
  const result: RoundResult = { pushed: 0, pulled: 0, conflicts: 0, issues: [], files: 0, skipped: 0 };
  const at = new Date().toISOString();

  const backup = (): void => {
    if (state.backedUp) return;
    createBackupSync(db, env.backupPaths, 'pre-sync');
    state.backedUp = true;
  };

  const localBooks = db.prepare('SELECT id, title, source_sha256 AS sha, char_count AS chars FROM book ORDER BY imported_at').all() as Array<{ id: string; title: string; sha: string; chars: number }>;
  if (!store.hasAnyScope() && localBooks.length > 0) backup();
  const localIds = new Set(localBooks.map((book) => book.id));
  const pendingDeletes = store.get<string[]>('pendingDeletes') ?? [];

  // 本机删掉的书：选了「从所有设备删除」的写删除标记，其余视为「只从这台电脑删除」
  for (const key of pendingDeletes) {
    const entry = next.books[key];
    if (entry) entry.deleted = { at, by: env.deviceId };
    for (const path of [PATHS.data(key), PATHS.source(key)]) if (view.files.has(path)) changes[path] = null;
    // 「从云端删除」但本机还留着这本书：保留关联、不再同步它
    const row = store.book(key);
    if (!(row?.bookId && localIds.has(row.bookId))) store.dropBook(key);
    store.dropScope(`book:${key}`);
  }
  if (pendingDeletes.length > 0) afterPush.push(() => store.set('pendingDeletes', (store.get<string[]>('pendingDeletes') ?? []).filter((key) => !pendingDeletes.includes(key))));
  for (const row of store.books()) {
    if (row.bookId && !localIds.has(row.bookId)) {
      store.putBook({ ...row, bookId: null, excluded: true, conflict: null });
      store.dropScope(`book:${row.syncKey}`);
    }
  }

  // 本机新书：同一个原文（SHA-256）已在云端就关联，否则分配新的同步键
  const linkedBooks = new Set(store.books().map((row) => row.bookId).filter(Boolean));
  for (const book of localBooks) {
    if (linkedBooks.has(book.id)) continue;
    const taken = new Set(store.books().filter((row) => row.bookId).map((row) => row.syncKey));
    const match = Object.entries(next.books).find(([key, entry]) => !entry.deleted && entry.sha256 === book.sha && !taken.has(key));
    if (match) {
      const [key, entry] = match;
      const conflict = entry.layout && entry.layout !== localLayout(env, book.id) ? 'layout' : null;
      store.putBook({ syncKey: key, bookId: book.id, sha256: book.sha, excluded: false, conflict });
    } else {
      store.putBook({ syncKey: newKey(), bookId: book.id, sha256: book.sha, excluded: false, conflict: null });
    }
  }

  // 云端的删除标记与新书
  for (const [key, entry] of Object.entries(next.books)) {
    const row = store.book(key);
    if (entry.deleted) {
      if (row?.bookId && !row.excluded) {
        const scope = store.scope(`book:${key}`);
        const local = readScope(db, linksOf(env), row.bookId);
        if (localDiff(scope.base, local.tables) > 0) {
          // 删除之后这台设备还改过这本书：保留并重新上传，不静默丢掉
          entry.deleted = null;
          store.dropScope(`book:${key}`);
        } else {
          backup();
          removeBook(ctx, row.bookId);
          store.dropBook(key);
          store.dropScope(`book:${key}`);
          result.pulled += 1;
          continue;
        }
      } else {
        if (row && !row.bookId) store.dropBook(key);
        continue;
      }
    }
    if (row && (row.bookId || row.excluded)) continue;
    const sourceSha = view.files.get(PATHS.source(key));
    const dataSha = view.files.get(PATHS.data(key));
    if (!entry.hasSource || !sourceSha || !dataSha) continue;
    try {
      const source = await remote.doc<SourceDoc>(PATHS.source(key), sourceSha);
      checkVersion(source, `《${entry.title}》的原文`);
      const data = await remote.doc<DataDoc>(PATHS.data(key), dataSha);
      checkVersion(data, `《${entry.title}》`);
      const bookRow = Object.values(data.tables.book ?? {})[0];
      if (!bookRow) throw new SyncCryptoError('缺少书目信息');
      const bookId = randomUUID();
      db.transaction(() => {
        materializeBook(ctx.repos, bookId, bookRow, source);
        store.putBook({ syncKey: key, bookId, sha256: entry.sha256, excluded: false, conflict: null });
      })();
      result.pulled += 1;
    } catch (error) {
      if (error instanceof SyncHalt) throw error;
      if (error instanceof SyncCryptoError || error instanceof SyntaxError) {
        result.issues.push({ code: 'SYNC_DECRYPT', message: `《${entry.title}》无法解密或已损坏，其他书照常同步`, scope: entry.title });
        continue;
      }
      throw error;
    }
  }

  // 每本书的数据
  const titles = new Map(db.prepare('SELECT id, title, char_count AS chars, source_sha256 AS sha FROM book').all().map((row) => [(row as { id: string }).id, row as { id: string; title: string; chars: number; sha: string }]));
  for (const row of store.books()) {
    if (!row.bookId || row.excluded) continue;
    const book = titles.get(row.bookId);
    if (!book) continue;
    if (row.conflict) {
      result.issues.push({ code: 'SYNC_LAYOUT', message: `《${book.title}》在两台设备上的分段不同，需要在「云端的书」里选择以哪边为准`, scope: book.title });
      continue;
    }
    if (bookBusy(env, row.bookId)) { result.skipped += 1; continue; }
    const force = env.forceLocal.has(row.syncKey);
    const synced = await syncScope(env, view, `book:${row.syncKey}`, PATHS.data(row.syncKey), row.bookId, force, book.title, changes, afterPush, result, backup);
    if (!synced) continue;
    const entry: ManifestEntry = next.books[row.syncKey] ?? { sha256: book.sha, title: book.title, chars: book.chars, hasSource: false, layout: null, deleted: null, updatedAt: at };
    entry.title = book.title;
    entry.chars = book.chars;
    entry.sha256 = book.sha;
    entry.deleted = null;
    entry.layout = localLayout(env, row.bookId);
    const sourcePath = PATHS.source(row.syncKey);
    const sourceThere = view.files.has(sourcePath) && changes[sourcePath] !== null;
    if (env.uploadSource && (!sourceThere || force)) {
      const encrypted = remote.encrypt(sourcePath, { format: SYNC_FORMAT_VERSION, schema: knownSchemaVersion(), ...readSource(db, row.bookId) } satisfies SourceDoc);
      if (encrypted.length > SOURCE_LIMIT) {
        result.issues.push({ code: 'SYNC_SOURCE_TOO_BIG', message: `《${book.title}》的原文太大，只同步分析，其他设备需要自己导入同一个 TXT`, scope: book.title });
      } else {
        changes[sourcePath] = encrypted;
        entry.hasSource = true;
      }
    } else {
      entry.hasSource = sourceThere;
    }
    if (JSON.stringify(entry) !== JSON.stringify(next.books[row.syncKey])) entry.updatedAt = at;
    next.books[row.syncKey] = entry;
  }

  // 跨书数据
  if (bookBusy(env, null)) result.skipped += 1;
  else await syncScope(env, view, 'global', PATHS.global, null, false, '方法与计划', changes, afterPush, result, backup);

  if (JSON.stringify(next.books) !== JSON.stringify(manifest.books)) {
    changes[PATHS.manifest] = remote.encrypt(PATHS.manifest, { ...next, format: SYNC_FORMAT_VERSION, schema: knownSchemaVersion(), rev: manifest.rev + 1 } satisfies Manifest);
  }

  const deviceInfo = { name: env.deviceName, at: store.get<string>('deviceWrittenAt') };
  const deviceStale = !view.files.has(PATHS.device(env.deviceId)) || store.get<string>('deviceWrittenName') !== env.deviceName || !deviceInfo.at || Date.now() - Date.parse(deviceInfo.at) > DEVICE_REFRESH_MS;
  if (Object.keys(changes).length > 0 || deviceStale) {
    const device: DeviceDoc = { format: SYNC_FORMAT_VERSION, schema: knownSchemaVersion(), id: env.deviceId, name: env.deviceName, os: `${process.platform} ${release()}`, appVersion: env.ctx.version, lastSyncAt: at };
    changes[PATHS.device(env.deviceId)] = remote.encrypt(PATHS.device(env.deviceId), device);
    afterPush.push(() => { store.set('deviceWrittenAt', at); store.set('deviceWrittenName', env.deviceName); });
  }

  const effective = Object.entries(changes).filter(([path, content]) => content !== null || view.files.has(path));
  if (effective.length === 0) {
    for (const done of afterPush) done({});
    return result;
  }
  const pushed = await remote.commit(view, Object.fromEntries(effective), `sync: ${env.deviceId.slice(0, 6)} ${at}`);
  for (const done of afterPush) done(pushed.shas);
  result.files = effective.length;
  for (const key of env.forceLocal) env.forceLocal.delete(key);
  await maybeCompact(env, pushed);
  return result;
}

async function readOrHalt<T>(remote: Remote, path: string, sha: string, what: string): Promise<T> {
  try {
    return await remote.doc<T>(path, sha);
  } catch (error) {
    if (error instanceof SyncCryptoError || error instanceof SyntaxError) throw new SyncHalt('error', 'SYNC_DECRYPT', `云端${what}无法解密或已损坏`);
    throw error;
  }
}

/** 一个范围：下载（云端变了才下）→ 合并 → 写回本机 → 准备推送；基线等推送成功后再存 */
async function syncScope(
  env: RoundEnv, view: RemoteView, scope: string, path: string, bookId: string | null, force: boolean, title: string,
  changes: Record<string, Buffer | null>, afterPush: Array<(shas: Record<string, string>) => void>, result: RoundResult, backup: () => void,
): Promise<boolean> {
  const { ctx, store, remote } = env;
  const db = ctx.repos.db;
  const base = store.scope(scope);
  const remoteSha = view.files.get(path) ?? null;
  const unchanged = remoteSha !== null && remoteSha === base.remoteSha;
  let remoteDoc: DataDoc | null = null;
  let stale = force || (remoteSha === null && base.remoteSha !== null);
  if (remoteSha && !force && (!unchanged || hasHeld(base.base))) {
    try {
      remoteDoc = await remote.doc<DataDoc>(path, remoteSha);
    } catch (error) {
      if (error instanceof SyncCryptoError || error instanceof SyntaxError) {
        result.issues.push({ code: 'SYNC_DECRYPT', message: `「${title}」的云端文件无法解密或已损坏，这个范围本轮跳过`, scope: title });
        return false;
      }
      throw error;
    }
    checkVersion(remoteDoc, `「${title}」`);
    if (remoteDoc.rev < base.rev) stale = true;
  }

  // 从这里到写回结束都是同步代码，期间不会插入用户的新改动
  const links = linksOf(env);
  const local = readScope(db, links, bookId);
  const fastPath = unchanged && !remoteDoc;
  const merge = fastPath
    ? { merged: local.tables, conflicts: 0, pulled: 0, pushed: localDiff(base.base, local.tables), risky: false }
    : mergeRows({ base: base.base, local: local.tables, remote: remoteDoc?.tables ?? {}, remoteStale: stale, foreignKeys: FOREIGN_KEYS });
  if (merge.risky) backup();
  const lenses = { ...(remoteDoc?.lenses ?? {}), ...local.lenses };
  const written = merge.pulled > 0
    ? db.transaction(() => {
      const applied = writeScope(db, links, bookId, merge.merged, lenses);
      if (!bookId) reconcileTopicMemory(ctx.repos, local.tables, merge.merged);
      return applied;
    })()
    : { held: new Set<string>(), written: 0, deleted: 0 };
  if (bookId && (written.written > 0 || written.deleted > 0)) {
    ctx.chapterChars.delete(bookId);
    ctx.repos.search.invalidate(bookId);
  }
  const nextBase = hashes(merge.merged, written.held);
  const needPush = remoteSha === null || merge.pushed > 0 || stale;
  result.pulled += merge.pulled;
  result.conflicts += merge.conflicts;
  const rev = Math.max(base.rev, remoteDoc?.rev ?? 0) + (needPush ? 1 : 0);
  if (needPush) {
    result.pushed += merge.pushed || Object.values(merge.merged).reduce((sum, rows) => sum + Object.keys(rows).length, 0);
    changes[path] = remote.encrypt(path, { format: SYNC_FORMAT_VERSION, schema: knownSchemaVersion(), rev, writer: env.deviceId, at: new Date().toISOString(), tables: merge.merged, lenses } satisfies DataDoc);
  }
  afterPush.push((shas) => store.saveScope(scope, { base: nextBase, remoteSha: needPush ? shas[path] ?? null : remoteSha, rev }));
  return true;
}

/** 历史压缩：提交太多时用当前树建一个无父提交，强制更新分支。只在自己刚推送成功后做 */
async function maybeCompact(env: RoundEnv, pushed: { commit: string; tree: string }): Promise<void> {
  const count = (env.store.get<number>('pushesSinceCompactCheck') ?? 0) + 1;
  if (count < COMPACT_CHECK_EVERY) {
    env.store.set('pushesSinceCompactCheck', count);
    return;
  }
  env.store.set('pushesSinceCompactCheck', 0);
  const { gh, repo } = env.remote;
  try {
    if ((await gh.commitCount(repo.fullName, repo.branch)) <= COMPACT_ABOVE) return;
    const commit = await gh.createCommit(repo.fullName, `sync: compact ${new Date().toISOString()}`, pushed.tree, []);
    await gh.updateRef(repo.fullName, repo.branch, commit, true);
    diag('sync.compact');
  } catch {
    diag('sync.compact:ERROR');
  }
}
