import type { ChapterOutlineEntry, OutlineStage } from '@inkframe/shared';
import type { Db } from '../driver';

interface OutlineRow {
  ordinal: number;
  chapterTitle: string;
  volume: string;
  id: string | null;
  runId: string;
  title: string;
  attrs: string;
}

export class OutlineRepo {
  constructor(private readonly db: Db) {}

  list(bookId: string): ChapterOutlineEntry[] {
    // 同一章保留最可信的一张卡片。重切后锚点不在原章的卡片不用于覆盖统计。
    const rows = this.db.prepare(`
      WITH candidates AS (
        SELECT n.id, n.run_id, n.title, n.attrs, c.ordinal,
          row_number() OVER (PARTITION BY c.ordinal ORDER BY n.review = 'confirmed' DESC, n.created_at DESC, n.id DESC) AS rank
        FROM node n
        JOIN chapter c ON c.book_id = n.book_id AND c.ordinal = json_extract(n.attrs, '$.chapter')
        JOIN run r ON r.id = n.run_id
        JOIN lens l ON l.id = r.lens_id
        WHERE n.book_id = ? AND n.type = 'chapter_outline' AND (n.incomplete = 0 OR l.key = 'outline')
          AND n.review NOT IN ('disputed', 'needs_reread')
          AND EXISTS (SELECT 1 FROM evidence e
            WHERE e.node_id = n.id AND e.removed_at IS NULL AND e.status = 'resolved' AND e.block_id BETWEEN c.start_block AND c.end_block)
      )
      SELECT c.ordinal, c.title AS chapterTitle, c.volume, n.id, n.run_id AS runId, n.title, n.attrs
      FROM chapter c LEFT JOIN candidates n ON n.ordinal = c.ordinal AND n.rank = 1
      WHERE c.book_id = ? ORDER BY c.ordinal
    `).all(bookId, bookId) as OutlineRow[];
    return rows.map(({ ordinal, chapterTitle, volume, id, runId, title, attrs }) => {
      const details = id ? JSON.parse(attrs) as Pick<NonNullable<ChapterOutlineEntry['card']>, 'role' | 'beats' | 'endState'> : null;
      return { ordinal, chapterTitle, volume, card: id && details ? { id, runId, title, role: details.role, beats: details.beats, endState: details.endState } : null };
    });
  }

  stage(bookId: string, from: number, to: number): { sourceHash: string; analysis: OutlineStage } | null {
    const row = this.db.prepare('SELECT source_hash AS sourceHash, content FROM outline_stage WHERE book_id = ? AND chapter_from = ? AND chapter_to = ?').get(bookId, from, to) as { sourceHash: string; content: string } | undefined;
    return row ? { sourceHash: row.sourceHash, analysis: JSON.parse(row.content) as OutlineStage } : null;
  }

  saveStage(bookId: string, from: number, to: number, sourceHash: string, analysis: OutlineStage): void {
    this.db.prepare(`INSERT INTO outline_stage (book_id, chapter_from, chapter_to, source_hash, content) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (book_id, chapter_from, chapter_to) DO UPDATE SET source_hash = excluded.source_hash, content = excluded.content`)
      .run(bookId, from, to, sourceHash, JSON.stringify(analysis));
  }
}
