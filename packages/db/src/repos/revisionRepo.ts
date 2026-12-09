import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface NodeRevisionRow {
  id: string;
  nodeId: string;
  seq: number;
  op: string;
  patch: string;
  before: string;
  note: string | null;
  at: string;
}

interface RawRevisionRow {
  id: string;
  node_id: string;
  seq: number;
  op: string;
  patch: string;
  before: string;
  note: string | null;
  at: string;
}

function toRevision(row: RawRevisionRow): NodeRevisionRow {
  return { id: row.id, nodeId: row.node_id, seq: row.seq, op: row.op, patch: row.patch, before: row.before, note: row.note, at: row.at };
}

/** 每次用户编辑写一条（S4 §4.2）；AI 草稿不写这里，它在 tool_call 里。只增不改。 */
export class NodeRevisionRepo {
  constructor(private readonly db: Db) {}

  insert(input: { nodeId: string; op: string; patch: unknown; before: unknown; note?: string | null }): NodeRevisionRow {
    const id = `r_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const next = this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM node_revision WHERE node_id = ?').get(input.nodeId) as { seq: number };
    this.db.prepare('INSERT INTO node_revision (id, node_id, seq, op, patch, before, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.nodeId, next.seq, input.op, JSON.stringify(input.patch), JSON.stringify(input.before), input.note ?? null, new Date().toISOString());
    return this.get(id)!;
  }

  get(id: string): NodeRevisionRow | undefined {
    const row = this.db.prepare('SELECT * FROM node_revision WHERE id = ?').get(id) as RawRevisionRow | undefined;
    return row ? toRevision(row) : undefined;
  }

  listByNode(nodeId: string): NodeRevisionRow[] {
    const rows = this.db.prepare('SELECT * FROM node_revision WHERE node_id = ? ORDER BY seq DESC').all(nodeId) as RawRevisionRow[];
    return rows.map(toRevision);
  }
}
