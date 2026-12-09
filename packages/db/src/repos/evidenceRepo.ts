import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export type EvidenceStatus = 'resolved' | 'unresolved';
export type LocatedBy = 'exact' | 'near' | 'scan' | 'none';
export type EvidenceRole = 'supports' | 'contradicts' | 'illustrates';

export interface EvidenceRow {
  id: string;
  nodeId: string | null;
  edgeId: string | null;
  blockId: number;
  charStart: number;
  charEnd: number;
  quote: string;
  status: EvidenceStatus;
  locatedBy: LocatedBy;
  createdAt: string;
  role: EvidenceRole;
  origin: 'ai' | 'user';
  /** 用户移除时记录，行保留：可撤销、可回滚（DEC-034 历史证据不被静默删除） */
  removedAt: string | null;
  removedReason: string | null;
}

interface RawEvidenceRow {
  id: string;
  node_id: string | null;
  edge_id: string | null;
  block_id: number;
  char_start: number;
  char_end: number;
  quote: string;
  status: EvidenceStatus;
  located_by: LocatedBy;
  created_at: string;
  role: EvidenceRole | null;
  origin: 'ai' | 'user' | null;
  removed_at: string | null;
  removed_reason: string | null;
}

function toEvidence(row: RawEvidenceRow): EvidenceRow {
  return {
    id: row.id,
    nodeId: row.node_id,
    edgeId: row.edge_id,
    blockId: row.block_id,
    charStart: row.char_start,
    charEnd: row.char_end,
    quote: row.quote,
    status: row.status,
    locatedBy: row.located_by,
    createdAt: row.created_at,
    role: row.role ?? 'supports',
    origin: row.origin ?? 'ai',
    removedAt: row.removed_at ?? null,
    removedReason: row.removed_reason ?? null,
  };
}

export class EvidenceRepo {
  constructor(private readonly db: Db) {}

  insert(input: {
    nodeId?: string;
    edgeId?: string;
    blockId: number;
    charStart: number;
    charEnd: number;
    quote: string;
    status: EvidenceStatus;
    locatedBy: LocatedBy;
    role?: EvidenceRole;
    origin?: 'ai' | 'user';
  }): EvidenceRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO evidence (id, node_id, edge_id, block_id, char_start, char_end, quote, status, located_by, created_at, role, origin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.nodeId ?? null,
        input.edgeId ?? null,
        input.blockId,
        input.charStart,
        input.charEnd,
        input.quote,
        input.status,
        input.locatedBy,
        now,
        input.role ?? 'supports',
        input.origin ?? 'ai',
      );
    return this.get(id)!;
  }

  get(id: string): EvidenceRow | undefined {
    const row = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id) as
      | RawEvidenceRow
      | undefined;
    return row ? toEvidence(row) : undefined;
  }

  /** 当前证据（不含已移除的） */
  listByNode(nodeId: string): EvidenceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence WHERE node_id = ? AND removed_at IS NULL ORDER BY created_at')
      .all(nodeId) as RawEvidenceRow[];
    return rows.map(toEvidence);
  }

  listByEdge(edgeId: string): EvidenceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence WHERE edge_id = ? AND removed_at IS NULL ORDER BY created_at')
      .all(edgeId) as RawEvidenceRow[];
    return rows.map(toEvidence);
  }

  remove(id: string, reason?: string): void {
    this.db.prepare('UPDATE evidence SET removed_at = ?, removed_reason = ? WHERE id = ? AND removed_at IS NULL').run(new Date().toISOString(), reason ?? null, id);
  }

  restore(id: string): void {
    this.db.prepare('UPDATE evidence SET removed_at = NULL, removed_reason = NULL WHERE id = ?').run(id);
  }

  /** 用户显式发起的重新定位：只改位置，不改引文 */
  relocate(id: string, anchor: { blockId: number; charStart: number; charEnd: number; locatedBy: LocatedBy }): void {
    this.db.prepare("UPDATE evidence SET block_id = ?, char_start = ?, char_end = ?, located_by = ?, status = 'resolved' WHERE id = ?")
      .run(anchor.blockId, anchor.charStart, anchor.charEnd, anchor.locatedBy, id);
  }
}
