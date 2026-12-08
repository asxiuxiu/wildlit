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

export function migrate(db: Db): number[] {
  const applied = appliedVersions(db);
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d+_.*\.sql$/.test(file))
    .sort();

  const run: number[] = [];
  for (const file of files) {
    const version = Number.parseInt(file.split('_')[0] ?? '', 10);
    if (!Number.isFinite(version) || applied.has(version)) continue;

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
