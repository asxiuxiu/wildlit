import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

/**
 * 驱动入口。仓储层只依赖这个函数产出的句柄；
 * 将来换 node:sqlite 时只改这里。
 */
export function openSqlite(file: string): Db {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('cache_size = -65536');
    db.pragma('temp_store = MEMORY');
    db.pragma('busy_timeout = 3000');
  } catch (error) {
    // 文件不是数据库（损坏）时第一条 pragma 就会失败：先释放句柄，Windows 上才不会锁住文件
    db.close();
    throw error;
  }
  return db;
}

export function transaction<T>(db: Db, fn: () => T): T {
  return db.transaction(fn)();
}

export function integrityCheck(db: Db): boolean {
  const rows = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
  return rows.length === 1 && rows[0]?.integrity_check === 'ok';
}
