import type { Db } from '../driver';
import { blockTextOf, normalizeForMatch } from '@inkframe/core';

export interface SearchHit {
  blockId: number;
  chapterOrdinal: number;
  chapterTitle: string;
  excerpt: string;
}

const MARK_START = '\u3014';
const MARK_END = '\u3015';
const CONTEXT = 24;

interface CandidateBlock {
  id: number;
  offset: number;
  length: number;
}

export class SearchRepo {
  private readonly cache = new Map<string, { text: string; blocks: CandidateBlock[] }>();

  constructor(private readonly db: Db) {}

  invalidate(bookId: string): void {
    this.cache.delete(bookId);
  }

  private load(bookId: string): { text: string; blocks: CandidateBlock[] } | undefined {
    const cached = this.cache.get(bookId);
    if (cached) return cached;
    const content = this.db.prepare('SELECT text FROM content WHERE book_id = ?').get(bookId) as
      | { text: string }
      | undefined;
    if (!content) return undefined;
    const blocks = this.db
      .prepare('SELECT id, "offset", length FROM block WHERE book_id = ? ORDER BY "offset"')
      .all(bookId) as CandidateBlock[];
    const entry = { text: content.text, blocks };
    this.cache.set(bookId, entry);
    if (this.cache.size > 4) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return entry;
  }

  search(bookId: string, query: string, limit = 20): SearchHit[] {
    const term = query.trim();
    if (term.length === 0) return [];

    const content = this.load(bookId);
    if (!content) return [];

    const candidates =
      [...term].length >= 3 ? this.searchFts(bookId, term, limit) : [];
    const blocks = candidates.length > 0 ? candidates : this.searchLike(bookId, term, limit);
    if (blocks.length === 0) return [];

    const chapterAt = this.db.prepare(
      `SELECT ordinal, title FROM chapter
       WHERE book_id = ? AND start_block <= ? AND end_block >= ?
       ORDER BY ordinal LIMIT 1`,
    );

    return blocks.map((block) => {
      const chapter = chapterAt.get(bookId, block.id, block.id) as
        | { ordinal: number; title: string }
        | undefined;
      return {
        blockId: block.id,
        chapterOrdinal: chapter?.ordinal ?? 0,
        chapterTitle: chapter?.title ?? '',
        excerpt: buildExcerpt(blockTextOf(content.text, block), term),
      };
    });
  }

  private searchFts(bookId: string, term: string, limit: number): CandidateBlock[] {
    const phrase = `"${term.replace(/"/g, '""')}"`;
    try {
      return this.db
        .prepare(
          `SELECT b.id, b."offset", b.length
           FROM block_fts
           JOIN block b ON b.id = block_fts.rowid
           WHERE block_fts MATCH ? AND b.book_id = ?
           ORDER BY rank
           LIMIT ?`,
        )
        .all(phrase, bookId, limit) as CandidateBlock[];
    } catch {
      return [];
    }
  }

  private searchLike(bookId: string, term: string, limit: number): CandidateBlock[] {
    const content = this.load(bookId);
    if (!content) return [];

    const blocks = content.blocks;

    const hits: CandidateBlock[] = [];
    let index = content.text.indexOf(term);
    while (index !== -1 && hits.length < limit) {
      const block = findBlock(blocks, index);
      if (block) hits.push(block);
      index = content.text.indexOf(term, index + Math.max(1, term.length));
    }
    return hits;
  }
}

function buildExcerpt(blockText: string, term: string): string {
  let index = blockText.indexOf(term);
  let length = term.length;
  if (index === -1) {
    const normalized = normalizeForMatch(blockText);
    const hit = normalized.text.indexOf(normalizeForMatch(term).text);
    if (hit !== -1) {
      index = normalized.map[hit] ?? -1;
      const end = normalized.map[hit + term.length];
      length = end !== undefined && index !== -1 ? end - index : term.length;
    }
  }
  if (index === -1) {
    return blockText.slice(0, CONTEXT * 2).replace(/\n/g, ' ');
  }
  const from = Math.max(0, index - CONTEXT);
  const to = Math.min(blockText.length, index + length + CONTEXT);
  const marked =
    blockText.slice(from, index) +
    MARK_START +
    blockText.slice(index, index + length) +
    MARK_END +
    blockText.slice(index + length, to);
  return marked.replace(/\n/g, ' ');
}

function findBlock(blocks: CandidateBlock[], charIndex: number): CandidateBlock | undefined {
  let low = 0;
  let high = blocks.length - 1;
  let found: CandidateBlock | undefined;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const block = blocks[mid]!;
    if (block.offset <= charIndex) {
      found = block;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}
