import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface LensRow {
  id: string;
  key: string;
  version: number;
  name: string;
  spec: string;
  builtin: number;
  createdAt: string | null;
}

interface RawLensRow {
  id: string;
  key: string;
  version: number;
  name: string;
  spec: string;
  builtin: number;
  created_at: string | null;
}

function toLens(row: RawLensRow): LensRow {
  return {
    id: row.id,
    key: row.key,
    version: row.version,
    name: row.name,
    spec: row.spec,
    builtin: row.builtin,
    createdAt: row.created_at,
  };
}

export class LensRepo {
  constructor(private readonly db: Db) {}

  insert(input: { key: string; version: number; name: string; spec: string; builtin?: boolean }): LensRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO lens (id, key, version, name, spec, builtin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.key, input.version, input.name, input.spec, input.builtin ? 1 : 0, now);
    return this.get(id)!;
  }

  get(id: string): LensRow | undefined {
    const row = this.db.prepare('SELECT * FROM lens WHERE id = ?').get(id) as RawLensRow | undefined;
    return row ? toLens(row) : undefined;
  }

  getByKey(key: string, version: number): LensRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM lens WHERE key = ? AND version = ?')
      .get(key, version) as RawLensRow | undefined;
    return row ? toLens(row) : undefined;
  }

  list(): LensRow[] {
    const rows = this.db.prepare('SELECT * FROM lens ORDER BY key, version').all() as RawLensRow[];
    return rows.map(toLens);
  }

  listBuiltins(): LensRow[] {
    const rows = this.db
      .prepare('SELECT * FROM lens WHERE builtin = 1 ORDER BY key, version')
      .all() as RawLensRow[];
    return rows.map(toLens);
  }
}
