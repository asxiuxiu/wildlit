import type { Db } from '../driver';

export interface RunEventRow {
  runId: string;
  seq: number;
  t: string;
  payload: string;
  at: string;
}

export class RunEventRepo {
  constructor(private readonly db: Db) {}

  insert(input: { runId: string; seq: number; t: string; payload: string }): void {
    this.db
      .prepare('INSERT INTO run_event (run_id, seq, t, payload, at) VALUES (?, ?, ?, ?, ?)')
      .run(input.runId, input.seq, input.t, input.payload, new Date().toISOString());
  }

  listAfter(runId: string, after: number): RunEventRow[] {
    const rows = this.db
      .prepare('SELECT run_id, seq, t, payload, at FROM run_event WHERE run_id = ? AND seq > ? ORDER BY seq')
      .all(runId, after) as Array<{ run_id: string; seq: number; t: string; payload: string; at: string }>;
    return rows.map((row) => ({ runId: row.run_id, seq: row.seq, t: row.t, payload: row.payload, at: row.at }));
  }

  maxSeq(runId: string): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM run_event WHERE run_id = ?').get(runId) as { seq: number };
    return row.seq;
  }
}
