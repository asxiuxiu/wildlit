import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Db } from './driver';

const MIGRATIONS_DIR = resolve(__dirname, '../migrations');

function appliedVersions(db: Db): Set<number> {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migration (
      version    INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const rows = db.prepare('SELECT version FROM schema_migration').all() as Array<{
    version: number;
  }>;
  return new Set(rows.map((row) => row.version));
}

function migrationFiles(): Array<{ version: number; file: string }> {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d+_.*\.sql$/.test(file))
    .sort()
    .map((file) => ({ version: Number.parseInt(file.split('_')[0] ?? '', 10), file }))
    .filter((entry) => Number.isFinite(entry.version));
}

/** 这个版本的应用认识的最高数据版本 */
export function knownSchemaVersion(): number {
  return Math.max(0, ...migrationFiles().map((entry) => entry.version));
}

/** 工作区当前的数据版本：已执行的最大迁移号；空库是 0 */
export function schemaVersion(db: Db): number {
  return Math.max(0, ...appliedVersions(db));
}

export interface MigrationPlan {
  /** 库里已有的数据版本 */
  current: number;
  /** 应用认识的最高版本 */
  known: number;
  /** 待执行的迁移号 */
  pending: number[];
  /** 库是装回旧版本之前由更新的应用写的 */
  tooNew: boolean;
}

export function migrationPlan(db: Db): MigrationPlan {
  const applied = appliedVersions(db);
  const files = migrationFiles();
  const current = Math.max(0, ...applied);
  const known = Math.max(0, ...files.map((entry) => entry.version));
  return { current, known, pending: files.filter((entry) => !applied.has(entry.version)).map((entry) => entry.version), tooNew: current > known };
}

export function migrate(db: Db): number[] {
  const applied = appliedVersions(db);
  const run: number[] = [];
  for (const { version, file } of migrationFiles()) {
    if (applied.has(version)) continue;

    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migration (version, applied_at) VALUES (?, ?)').run(
        version,
        new Date().toISOString(),
      );
    })();
    run.push(version);
  }
  return run;
}
