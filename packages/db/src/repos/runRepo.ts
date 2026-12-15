import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'awaiting_scope';
export type RunDepth = 'quick' | 'deep';

export interface RunRow {
  id: string;
  bookId: string;
  lensId: string;
  lensVersion: number;
  scope: string;
  modelRef: string;
  depth: RunDepth;
  status: RunStatus;
  paused: boolean;
  stopReason: string | null;
  tokenIn: number;
  tokenOut: number;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  /** 重新检查运行的目标节点；普通运行为 null */
  targetNodeId: string | null;
  /** 自由提问运行里读者的问题；内置镜头为 null */
  question: string | null;
}

interface RawRunRow {
  id: string;
  book_id: string;
  lens_id: string;
  lens_version: number;
  scope: string;
  model_ref: string;
  depth: RunDepth;
  status: RunStatus;
  paused: number;
  stop_reason: string | null;
  token_in: number;
  token_out: number;
  started_at: string | null;
  ended_at: string | null;
  error: string | null;
  target_node_id: string | null;
  question?: string | null;
}

function toRun(row: RawRunRow): RunRow {
  return {
    id: row.id,
    bookId: row.book_id,
    lensId: row.lens_id,
    lensVersion: row.lens_version,
    scope: row.scope,
    modelRef: row.model_ref,
    depth: row.depth,
    status: row.status,
    paused: row.paused === 1,
    stopReason: row.stop_reason,
    tokenIn: row.token_in,
    tokenOut: row.token_out,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    error: row.error,
    targetNodeId: row.target_node_id ?? null,
    question: row.question ?? null,
  };
}

export class RunRepo {
  constructor(private readonly db: Db) {}

  insert(input: {
    bookId: string;
    lensId: string;
    lensVersion: number;
    scope: string;
    modelRef: string;
    depth?: RunDepth;
    targetNodeId?: string;
    question?: string;
  }): RunRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO run (id, book_id, lens_id, lens_version, scope, model_ref, depth, status, started_at, target_node_id, question)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
      )
      .run(id, input.bookId, input.lensId, input.lensVersion, input.scope, input.modelRef, input.depth ?? 'quick', now, input.targetNodeId ?? null, input.question ?? null);
    return this.get(id)!;
  }

  get(id: string): RunRow | undefined {
    const row = this.db.prepare('SELECT * FROM run WHERE id = ?').get(id) as RawRunRow | undefined;
    return row ? toRun(row) : undefined;
  }

  update(
    id: string,
    patch: Partial<{
      status: RunStatus;
      paused: boolean;
      stopReason: string | null;
      tokenIn: number;
      tokenOut: number;
      endedAt: string | null;
      error: string | null;
    }>,
  ): RunRow | undefined {
    const sets: string[] = [];
    const values: unknown[] = [];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.paused !== undefined) {
      sets.push('paused = ?');
      values.push(patch.paused ? 1 : 0);
    }
    if (patch.stopReason !== undefined) {
      sets.push('stop_reason = ?');
      values.push(patch.stopReason);
    }
    if (patch.tokenIn !== undefined) {
      sets.push('token_in = ?');
      values.push(patch.tokenIn);
    }
    if (patch.tokenOut !== undefined) {
      sets.push('token_out = ?');
      values.push(patch.tokenOut);
    }
    if (patch.endedAt !== undefined) {
      sets.push('ended_at = ?');
      values.push(patch.endedAt);
    }
    if (patch.error !== undefined) {
      sets.push('error = ?');
      values.push(patch.error);
    }
    if (sets.length === 0) return this.get(id);
    values.push(id);
    this.db.prepare(`UPDATE run SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.get(id);
  }

  listActive(): RunRow[] {
    const rows = this.db
      .prepare("SELECT * FROM run WHERE status IN ('queued', 'running', 'awaiting_scope')")
      .all() as RawRunRow[];
    return rows.map(toRun);
  }

  remove(id: string): void {
    this.db.transaction(() => {
      // 讨论和结论使用多态目标，必须在级联删除图谱之前定位。
      for (const table of ['conclusion', 'thread']) {
        this.db.prepare(`DELETE FROM ${table} WHERE
          (target_kind = 'node' AND target_id IN (SELECT id FROM node WHERE run_id = @id))
          OR (target_kind = 'edge' AND target_id IN (SELECT id FROM edge WHERE run_id = @id))
          OR (target_kind = 'evidence' AND target_id IN (
            SELECT id FROM evidence WHERE node_id IN (SELECT id FROM node WHERE run_id = @id)
              OR edge_id IN (SELECT id FROM edge WHERE run_id = @id)
          ))`).run({ id });
      }
      this.db.prepare('DELETE FROM view_state WHERE key IN (?, ?, ?)').run(`tree:run:${id}`, `flow:run:${id}`, `table:run:${id}`);
      this.db.prepare('DELETE FROM run WHERE id = ?').run(id);
    })();
  }

  listByBook(bookId: string): RunRow[] {
    const rows = this.db
      .prepare('SELECT * FROM run WHERE book_id = ? ORDER BY started_at DESC')
      .all(bookId) as RawRunRow[];
    return rows.map(toRun);
  }
}
