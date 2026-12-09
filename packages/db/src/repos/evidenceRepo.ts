import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export type EvidenceStatus = 'resolved' | 'unresolved';
export type LocatedBy = 'exact' | 'near' | 'scan' | 'none';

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
  }): EvidenceRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO evidence (id, node_id, edge_id, block_id, char_start, char_end, quote, status, located_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      );
    return this.get(id)!;
  }

  get(id: string): EvidenceRow | undefined {
    const row = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id) as
      | RawEvidenceRow
      | undefined;
    return row ? toEvidence(row) : undefined;
  }

  listByNode(nodeId: string): EvidenceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence WHERE node_id = ? ORDER BY created_at')
      .all(nodeId) as RawEvidenceRow[];
    return rows.map(toEvidence);
  }

  listByEdge(edgeId: string): EvidenceRow[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence WHERE edge_id = ? ORDER BY created_at')
      .all(edgeId) as RawEvidenceRow[];
    return rows.map(toEvidence);
  }
}
