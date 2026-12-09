import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface RunRejectedRow {
  id: string;
  runId: string;
  seq: number;
  reason: string;
  payload: string;
  at: string;
}

interface RawRunRejectedRow {
  id: string;
  run_id: string;
  seq: number;
  reason: string;
  payload: string;
  at: string;
}

function toRunRejected(row: RawRunRejectedRow): RunRejectedRow {
  return {
    id: row.id,
    runId: row.run_id,
    seq: row.seq,
    reason: row.reason,
    payload: row.payload,
    at: row.at,
  };
}

export class RunRejectedRepo {
  constructor(private readonly db: Db) {}

  insert(input: { runId: string; seq: number; reason: string; payload: string }): RunRejectedRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO run_rejected (id, run_id, seq, reason, payload, at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.runId, input.seq, input.reason, input.payload, now);
    return this.get(id)!;
  }

  get(id: string): RunRejectedRow | undefined {
    const row = this.db.prepare('SELECT * FROM run_rejected WHERE id = ?').get(id) as
      | RawRunRejectedRow
      | undefined;
    return row ? toRunRejected(row) : undefined;
  }

  listByRun(runId: string): RunRejectedRow[] {
    const rows = this.db
      .prepare('SELECT * FROM run_rejected WHERE run_id = ? ORDER BY seq')
      .all(runId) as RawRunRejectedRow[];
    return rows.map(toRunRejected);
  }
}
