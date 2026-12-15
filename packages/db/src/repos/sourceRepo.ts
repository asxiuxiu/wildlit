import type { ModelInfo, ProviderHeaders, ProviderProtocol, SourceTestResult } from '@inkframe/shared';
import type { Db } from '../driver';

export interface SourceRow {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  headers: ProviderHeaders;
  models: ModelInfo[];
  lastTest: SourceTestResult | null;
  createdAt: string;
  updatedAt: string;
}

interface RawRow {
  id: string;
  name: string;
  protocol: string;
  base_url: string;
  headers: string | null;
  models: string;
  last_test: string | null;
  created_at: string;
  updated_at: string;
}

function parseHeaders(raw: string | null): ProviderHeaders {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const headers: ProviderHeaders = {};
    for (const [name, value] of Object.entries(parsed)) {
      if (typeof value === 'string') headers[name] = value;
    }
    return headers;
  } catch {
    return {};
  }
}

function deserialize(row: RawRow): SourceRow {
  return {
    id: row.id,
    name: row.name,
    protocol: row.protocol as ProviderProtocol,
    baseUrl: row.base_url,
    headers: parseHeaders(row.headers),
    models: JSON.parse(row.models) as ModelInfo[],
    lastTest: row.last_test ? (JSON.parse(row.last_test) as SourceTestResult) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SourceRepo {
  constructor(private readonly db: Db) {}

  list(): SourceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM source ORDER BY updated_at DESC')
      .all() as RawRow[];
    return rows.map(deserialize);
  }

  get(id: string): SourceRow | null {
    const row = this.db.prepare('SELECT * FROM source WHERE id = ?').get(id) as RawRow | undefined;
    return row ? deserialize(row) : null;
  }

  insert(input: {
    id: string;
    name: string;
    protocol: ProviderProtocol;
    baseUrl: string;
    headers?: ProviderHeaders;
    models: ModelInfo[];
  }): SourceRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO source (id, name, protocol, base_url, headers, models, last_test, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        input.id,
        input.name,
        input.protocol,
        input.baseUrl,
        JSON.stringify(input.headers ?? {}),
        JSON.stringify(input.models),
        now,
        now,
      );
    return this.get(input.id)!;
  }

  update(
    id: string,
    patch: {
      name?: string;
      protocol?: ProviderProtocol;
      baseUrl?: string;
      headers?: ProviderHeaders;
      models?: ModelInfo[];
      lastTest?: SourceTestResult | null;
    },
  ): SourceRow | null {
    const current = this.get(id);
    if (!current) return null;
    const next: SourceRow = {
      ...current,
      name: patch.name ?? current.name,
      protocol: patch.protocol ?? current.protocol,
      baseUrl: patch.baseUrl ?? current.baseUrl,
      headers: patch.headers ?? current.headers,
      models: patch.models ?? current.models,
      lastTest: patch.lastTest === undefined ? current.lastTest : patch.lastTest,
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE source
         SET name = ?, protocol = ?, base_url = ?, headers = ?, models = ?, last_test = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.name,
        next.protocol,
        next.baseUrl,
        JSON.stringify(next.headers),
        JSON.stringify(next.models),
        next.lastTest ? JSON.stringify(next.lastTest) : null,
        next.updatedAt,
        id,
      );
    return this.get(id);
  }

  delete(id: string): boolean {
    const result = this.db.prepare('DELETE FROM source WHERE id = ?').run(id);
    return result.changes > 0;
  }
}
