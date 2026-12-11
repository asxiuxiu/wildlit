import type { Db } from '@inkframe/db';
import type { SyncLogEntry } from '@inkframe/shared';
import type { BaseHashes } from './merge';

/** 本机同步状态（013_sync.sql）：键值、每个范围的基线、书与同步键、同步记录。令牌与密钥不在这里 */

export interface ScopeBase { base: BaseHashes; remoteSha: string | null; rev: number; syncedAt: string | null }
export interface SyncBookRow { syncKey: string; bookId: string | null; sha256: string; excluded: boolean; conflict: string | null }

const now = (): string => new Date().toISOString();

export class SyncStore {
  constructor(readonly db: Db) {}

  get<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM sync_kv WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.value) as T; } catch { return null; }
  }

  set(key: string, value: unknown): void {
    if (value === null || value === undefined) {
      this.db.prepare('DELETE FROM sync_kv WHERE key = ?').run(key);
      return;
    }
    this.db.prepare('INSERT INTO sync_kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, JSON.stringify(value), now());
  }

  scope(scope: string): ScopeBase {
    const row = this.db.prepare('SELECT base, remote_sha, rev, synced_at FROM sync_scope WHERE scope = ?').get(scope) as { base: string; remote_sha: string | null; rev: number; synced_at: string | null } | undefined;
    if (!row) return { base: {}, remoteSha: null, rev: 0, syncedAt: null };
    let base: BaseHashes = {};
    try { base = JSON.parse(row.base) as BaseHashes; } catch { base = {}; }
    return { base, remoteSha: row.remote_sha, rev: row.rev, syncedAt: row.synced_at };
  }

  hasAnyScope(): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM sync_scope LIMIT 1').get());
  }

  saveScope(scope: string, value: Omit<ScopeBase, 'syncedAt'>): void {
    this.db.prepare('INSERT INTO sync_scope (scope, base, remote_sha, rev, synced_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (scope) DO UPDATE SET base = excluded.base, remote_sha = excluded.remote_sha, rev = excluded.rev, synced_at = excluded.synced_at')
      .run(scope, JSON.stringify(value.base), value.remoteSha, value.rev, now());
  }

  dropScope(scope: string): void {
    this.db.prepare('DELETE FROM sync_scope WHERE scope = ?').run(scope);
  }

  books(): SyncBookRow[] {
    return (this.db.prepare('SELECT sync_key, book_id, sha256, excluded, conflict FROM sync_book ORDER BY linked_at').all() as Array<{ sync_key: string; book_id: string | null; sha256: string; excluded: number; conflict: string | null }>)
      .map((row) => ({ syncKey: row.sync_key, bookId: row.book_id, sha256: row.sha256, excluded: row.excluded === 1, conflict: row.conflict }));
  }

  book(key: string): SyncBookRow | undefined {
    return this.books().find((row) => row.syncKey === key);
  }

  putBook(row: SyncBookRow): void {
    this.db.prepare('INSERT INTO sync_book (sync_key, book_id, sha256, excluded, conflict, linked_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (sync_key) DO UPDATE SET book_id = excluded.book_id, sha256 = excluded.sha256, excluded = excluded.excluded, conflict = excluded.conflict')
      .run(row.syncKey, row.bookId, row.sha256, row.excluded ? 1 : 0, row.conflict, now());
  }

  dropBook(key: string): void {
    this.db.prepare('DELETE FROM sync_book WHERE sync_key = ?').run(key);
  }

  log(entry: Omit<SyncLogEntry, 'id'>): SyncLogEntry {
    const info = this.db.prepare('INSERT INTO sync_log (at, ok, reason, ms, pushed, pulled, conflicts, code, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.at, entry.ok ? 1 : 0, entry.reason, entry.ms, entry.pushed, entry.pulled, entry.conflicts, entry.code, entry.message);
    this.db.prepare('DELETE FROM sync_log WHERE id <= (SELECT MAX(id) FROM sync_log) - 200').run();
    return { ...entry, id: Number(info.lastInsertRowid) };
  }

  logs(limit = 50): SyncLogEntry[] {
    return (this.db.prepare('SELECT * FROM sync_log ORDER BY id DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>).map((row) => ({
      id: row.id as number, at: row.at as string, ok: row.ok === 1, reason: row.reason as string, ms: row.ms as number,
      pushed: row.pushed as number, pulled: row.pulled as number, conflicts: row.conflicts as number, code: (row.code as string | null) ?? null, message: (row.message as string | null) ?? null,
    }));
  }

  /** 断开同步：本机数据不动，只清掉同步状态；设备 ID、设置和同步记录保留 */
  clear(): void {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM sync_kv WHERE key NOT IN ('deviceId', 'settings')").run();
      this.db.prepare('DELETE FROM sync_scope').run();
      this.db.prepare('DELETE FROM sync_book').run();
    })();
  }
}
