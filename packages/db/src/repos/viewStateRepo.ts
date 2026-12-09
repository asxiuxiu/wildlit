import type { Db } from '../driver';

export interface ViewStateRow {
  key: string;
  positions: string;
  viewport: string;
  collapsed: string;
  filters: string;
  updatedAt: string;
}

interface RawViewStateRow {
  key: string;
  positions: string;
  viewport: string;
  collapsed: string;
  filters: string;
  updated_at: string;
}

export class ViewStateRepo {
  constructor(private readonly db: Db) {}

  get(key: string): ViewStateRow | undefined {
    const row = this.db.prepare('SELECT * FROM view_state WHERE key = ?').get(key) as RawViewStateRow | undefined;
    return row ? { key: row.key, positions: row.positions, viewport: row.viewport, collapsed: row.collapsed, filters: row.filters, updatedAt: row.updated_at } : undefined;
  }

  put(input: Omit<ViewStateRow, 'updatedAt'>): ViewStateRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO view_state (key, positions, viewport, collapsed, filters, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET positions = excluded.positions, viewport = excluded.viewport,
           collapsed = excluded.collapsed, filters = excluded.filters, updated_at = excluded.updated_at`,
      )
      .run(input.key, input.positions, input.viewport, input.collapsed, input.filters, now);
    return this.get(input.key)!;
  }

}
