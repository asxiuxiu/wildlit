import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface ToolCallRow {
  id: string;
  runId: string;
  seq: number;
  tool: string;
  args: string;
  result: string | null;
  ok: boolean;
  error: string | null;
  durationMs: number | null;
  at: string;
}

interface RawToolCallRow {
  id: string;
  run_id: string;
  seq: number;
  tool: string;
  args: string;
  result: string | null;
  ok: number;
  error: string | null;
  duration_ms: number | null;
  at: string;
}

function toToolCall(row: RawToolCallRow): ToolCallRow {
  return {
    id: row.id,
    runId: row.run_id,
    seq: row.seq,
    tool: row.tool,
    args: row.args,
    result: row.result,
    ok: row.ok === 1,
    error: row.error,
    durationMs: row.duration_ms,
    at: row.at,
  };
}

export class ToolCallRepo {
  constructor(private readonly db: Db) {}

  insert(input: {
    runId: string;
    seq: number;
    tool: string;
    args: string;
    result?: string;
    ok: boolean;
    error?: string;
    durationMs?: number;
  }): ToolCallRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO tool_call (id, run_id, seq, tool, args, result, ok, error, duration_ms, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.runId,
        input.seq,
        input.tool,
        input.args,
        input.result ?? null,
        input.ok ? 1 : 0,
        input.error ?? null,
        input.durationMs ?? null,
        now,
      );
    return this.get(id)!;
  }

  get(id: string): ToolCallRow | undefined {
    const row = this.db.prepare('SELECT * FROM tool_call WHERE id = ?').get(id) as
      | RawToolCallRow
      | undefined;
    return row ? toToolCall(row) : undefined;
  }

  listByRun(runId: string): ToolCallRow[] {
    const rows = this.db
      .prepare('SELECT * FROM tool_call WHERE run_id = ? ORDER BY seq')
      .all(runId) as RawToolCallRow[];
    return rows.map(toToolCall);
  }

  countByRun(runId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM tool_call WHERE run_id = ?')
      .get(runId) as { n: number };
    return row.n;
  }
}
