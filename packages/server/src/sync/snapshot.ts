import { createHash } from 'node:crypto';
import type { Db, Repos } from '@inkframe/db';
import type { BlockKind } from '@inkframe/core';
import type { ForeignKey, Row, TableRows } from './merge';

/**
 * 同步范围 ↔ 数据库行（SYNC.md 第五、六节）。
 * 序列化时把本机标识换成跨设备一致的写法：book.id → bk_<同步键>，block.id → 书内序号，lens.id → ln_<key>_<version>；
 * 写回时再换回本机的值。写回只做 INSERT … ON CONFLICT DO UPDATE（不触发级联删除），不可修改的表只插入。
 */

interface TableSpec {
  table: string;
  columns: readonly string[];
  pk: readonly string[];
  /** 存 block.id 的整数列 */
  blockColumns?: readonly string[];
  /** 可能藏着 blockId/startBlock/endBlock 的 JSON 文本列 */
  jsonColumns?: readonly string[];
  /** 只插入不更新（定稿版本） */
  immutable?: boolean;
  /** 本书范围的 WHERE（参数都是 bookId） */
  bookWhere?: string;
  /** 跨书范围的 WHERE；没有表示这张表不进 global */
  globalWhere?: string;
}

const EX_BOOK = 'e.book_id = ?';
const EX_GLOBAL = 'e.book_id IS NULL';
const exerciseChain = (cond: string) => ({
  attempt: `exercise_id IN (SELECT e.id FROM exercise e WHERE ${cond})`,
  artifact: `attempt_id IN (SELECT a.id FROM attempt a JOIN exercise e ON e.id = a.exercise_id WHERE ${cond})`,
  artifact_version: `artifact_id IN (SELECT f.id FROM artifact f JOIN attempt a ON a.id = f.attempt_id JOIN exercise e ON e.id = a.exercise_id WHERE ${cond})`,
  feedback: `attempt_id IN (SELECT a.id FROM attempt a JOIN exercise e ON e.id = a.exercise_id WHERE ${cond})`,
  feedback_violation: `feedback_id IN (SELECT b.id FROM feedback b JOIN attempt a ON a.id = b.attempt_id JOIN exercise e ON e.id = a.exercise_id WHERE ${cond})`,
});
const BOOK_EX = exerciseChain(EX_BOOK);
const GLOBAL_EX = exerciseChain(EX_GLOBAL);

/** 顺序满足外键依赖：父表在前 */
const TABLES: readonly TableSpec[] = [
  { table: 'book', columns: ['id', 'title', 'source_sha256', 'source_charset', 'char_count', 'imported_at'], pk: ['id'], bookWhere: 'id = ?' },
  { table: 'chapter_revision', columns: ['id', 'book_id', 'payload', 'created_at'], pk: ['id'], jsonColumns: ['payload'], bookWhere: 'book_id = ?' },
  { table: 'read_position', columns: ['book_id', 'chapter_ordinal', 'block_id', 'offset_in_block', 'updated_at'], pk: ['book_id'], blockColumns: ['block_id'], bookWhere: 'book_id = ?' },
  { table: 'run', columns: ['id', 'book_id', 'lens_id', 'lens_version', 'scope', 'model_ref', 'status', 'paused', 'stop_reason', 'token_in', 'token_out', 'started_at', 'ended_at', 'error', 'depth', 'target_node_id', 'question'], pk: ['id'], jsonColumns: ['scope'], bookWhere: 'book_id = ?' },
  { table: 'node', columns: ['id', 'run_id', 'book_id', 'type', 'title', 'summary', 'attrs', 'status', 'incomplete', 'created_at', 'origin', 'review', 'children_hash', 'updated_at', 'reviewed_by_user', 'children_seen'], pk: ['id'], jsonColumns: ['attrs'], bookWhere: 'book_id = ?' },
  { table: 'edge', columns: ['id', 'run_id', 'book_id', 'from_node', 'to_node', 'type', 'note', 'created_at', 'origin', 'review', 'removed_at'], pk: ['id'], bookWhere: 'book_id = ?' },
  { table: 'evidence', columns: ['id', 'node_id', 'edge_id', 'block_id', 'char_start', 'char_end', 'quote', 'status', 'located_by', 'created_at', 'role', 'origin', 'removed_at', 'removed_reason'], pk: ['id'], blockColumns: ['block_id'], bookWhere: '(node_id IN (SELECT id FROM node WHERE book_id = ?) OR edge_id IN (SELECT id FROM edge WHERE book_id = ?))' },
  { table: 'thread', columns: ['id', 'book_id', 'target_kind', 'target_id', 'created_at'], pk: ['id'], bookWhere: 'book_id = ?' },
  { table: 'message', columns: ['id', 'thread_id', 'role', 'author_model', 'content', 'refs', 'status', 'at'], pk: ['id'], jsonColumns: ['refs'], bookWhere: 'thread_id IN (SELECT id FROM thread WHERE book_id = ?)' },
  { table: 'conclusion', columns: ['id', 'book_id', 'thread_id', 'target_kind', 'target_id', 'body_md', 'applies_when', 'not_when', 'review', 'primary_flag', 'supersedes', 'at', 'deleted_at'], pk: ['id'], bookWhere: 'book_id = ?' },
  { table: 'node_revision', columns: ['id', 'node_id', 'seq', 'op', 'patch', 'before', 'note', 'at'], pk: ['id'], jsonColumns: ['patch', 'before'], bookWhere: 'node_id IN (SELECT id FROM node WHERE book_id = ?)' },
  { table: 'outline_stage', columns: ['book_id', 'chapter_from', 'chapter_to', 'source_hash', 'content'], pk: ['book_id', 'chapter_from', 'chapter_to'], jsonColumns: ['content'], bookWhere: 'book_id = ?' },
  { table: 'method', columns: ['id', 'name', 'claim_md', 'applies_when', 'not_when', 'explanation', 'origin', 'source_kind', 'source_id', 'source_label', 'created_at', 'updated_at', 'deleted_at'], pk: ['id'], globalWhere: '1 = 1' },
  { table: 'method_link', columns: ['method_id', 'kind', 'ref_id', 'label', 'book_id', 'created_at'], pk: ['method_id', 'kind', 'ref_id'], globalWhere: '1 = 1' },
  { table: 'topic', columns: ['id', 'revision', 'content', 'updated_at'], pk: ['id'], jsonColumns: ['content'], globalWhere: '1 = 1' },
  { table: 'topic_erasure', columns: ['id', 'purge'], pk: ['id'], globalWhere: '1 = 1' },
  { table: 'reflection', columns: ['id', 'revision', 'content', 'updated_at'], pk: ['id'], globalWhere: '1 = 1' },
  { table: 'reflection_revision', columns: ['reflection_id', 'revision', 'content', 'updated_at'], pk: ['reflection_id', 'revision'], globalWhere: '1 = 1' },
  { table: 'reflection_dialogue', columns: ['id', 'reflection_id', 'payload', 'at'], pk: ['id'], globalWhere: '1 = 1' },
  { table: 'writing_plan', columns: ['id', 'content', 'revision', 'updated_at'], pk: ['id'], globalWhere: '1 = 1' },
  { table: 'writing_plan_revision', columns: ['plan_id', 'revision', 'content', 'updated_at'], pk: ['plan_id', 'revision'], globalWhere: '1 = 1' },
  { table: 'exercise', columns: ['id', 'book_id', 'source_kind', 'source_id', 'title', 'spec', 'source_snapshot', 'status', 'created_at', 'closed_at'], pk: ['id'], jsonColumns: ['spec', 'source_snapshot'], bookWhere: 'book_id = ?', globalWhere: 'book_id IS NULL' },
  { table: 'attempt', columns: ['id', 'exercise_id', 'round', 'status', 'autosave', 'autosaved_at', 'submitted_at', 'created_at', 'closed_at', 'base_version_id', 'review', 'reviewed_at'], pk: ['id'], jsonColumns: ['autosave'], bookWhere: BOOK_EX.attempt, globalWhere: GLOBAL_EX.attempt },
  { table: 'artifact', columns: ['id', 'attempt_id', 'kind', 'content', 'created_at', 'updated_at'], pk: ['id'], jsonColumns: ['content'], bookWhere: BOOK_EX.artifact, globalWhere: GLOBAL_EX.artifact },
  { table: 'artifact_version', columns: ['id', 'artifact_id', 'seq', 'snapshot', 'frozen', 'label', 'created_at'], pk: ['id'], jsonColumns: ['snapshot'], immutable: true, bookWhere: BOOK_EX.artifact_version, globalWhere: GLOBAL_EX.artifact_version },
  { table: 'feedback', columns: ['id', 'attempt_id', 'version_id', 'report', 'model_ref', 'status', 'error', 'created_at', 'ready_at'], pk: ['id'], jsonColumns: ['report'], bookWhere: BOOK_EX.feedback, globalWhere: GLOBAL_EX.feedback },
  { table: 'feedback_violation', columns: ['id', 'feedback_id', 'kind', 'section', 'excerpt', 'at'], pk: ['id'], bookWhere: BOOK_EX.feedback_violation, globalWhere: GLOBAL_EX.feedback_violation },
];

/** 章节作为一个整体合并：两边各改一部分会让章节区间对不上正文 */
export const CHAPTERS = '_chapters';
const CHAPTER_COLUMNS = ['id', 'ordinal', 'title', 'start_block', 'end_block', 'source', 'confidence', 'volume'] as const;

export const FOREIGN_KEYS: readonly ForeignKey[] = [
  { table: 'reflection_revision', column: 'reflection_id', parent: 'reflection' },
  { table: 'reflection_dialogue', column: 'reflection_id', parent: 'reflection' },
  { table: 'chapter_revision', column: 'book_id', parent: 'book' },
  { table: 'read_position', column: 'book_id', parent: 'book' },
  { table: 'run', column: 'book_id', parent: 'book' },
  { table: 'node', column: 'run_id', parent: 'run' },
  { table: 'edge', column: 'run_id', parent: 'run' },
  { table: 'edge', column: 'from_node', parent: 'node' },
  { table: 'edge', column: 'to_node', parent: 'node' },
  { table: 'evidence', column: 'node_id', parent: 'node' },
  { table: 'evidence', column: 'edge_id', parent: 'edge' },
  { table: 'thread', column: 'book_id', parent: 'book' },
  { table: 'message', column: 'thread_id', parent: 'thread' },
  { table: 'conclusion', column: 'thread_id', parent: 'thread', onMissing: 'null' },
  { table: 'node_revision', column: 'node_id', parent: 'node' },
  { table: 'outline_stage', column: 'book_id', parent: 'book' },
  { table: 'method_link', column: 'method_id', parent: 'method' },
  { table: 'writing_plan_revision', column: 'plan_id', parent: 'writing_plan' },
  { table: 'attempt', column: 'exercise_id', parent: 'exercise' },
  { table: 'artifact', column: 'attempt_id', parent: 'attempt' },
  { table: 'artifact_version', column: 'artifact_id', parent: 'artifact' },
  { table: 'feedback', column: 'attempt_id', parent: 'attempt' },
  { table: 'feedback_violation', column: 'feedback_id', parent: 'feedback' },
];

export interface LensDef { key: string; version: number; name: string; spec: string; builtin: number }

export interface ScopeData {
  tables: TableRows;
  /** run.lens_id 引用到的拆法：本机没有时按它补上 */
  lenses: Record<string, LensDef>;
}

/** 同步键 ↔ 本机书 id */
export interface BookLinks {
  toKey: Map<string, string>;
  toLocal: Map<string, string>;
}

export const cloudBookId = (key: string): string => `bk_${key}`;
const CLOUD_BOOK = /bk_[0-9a-f]{16}/g;
const BLOCK_KEYS = new Set(['blockId', 'startBlock', 'endBlock', 'block_id', 'start_block', 'end_block']);

const quote = (column: string): string => `"${column}"`;

interface Translator {
  bookOut: (text: string) => string;
  bookIn: (text: string) => string;
  /** 书内 block：本机 id ↔ 序号；global 范围没有 */
  blockOut: ((id: number) => number) | null;
  blockIn: ((ordinal: number) => number) | null;
  lensOut: (id: string) => string;
  lensIn: (id: string) => string;
}

function bookTranslator(links: BookLinks): Pick<Translator, 'bookOut' | 'bookIn'> {
  const locals = [...links.toKey.keys()].filter(Boolean);
  const pattern = locals.length > 0 ? new RegExp(locals.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
  return {
    bookOut: (text) => (pattern ? text.replace(pattern, (id) => cloudBookId(links.toKey.get(id)!)) : text),
    bookIn: (text) => text.replace(CLOUD_BOOK, (cloud) => links.toLocal.get(cloud.slice(3)) ?? cloud),
  };
}

function walkBlocks(value: unknown, fn: (n: number) => number): { value: unknown; changed: boolean } {
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((item) => { const next = walkBlocks(item, fn); changed ||= next.changed; return next.value; });
    return { value: changed ? out : value, changed };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (BLOCK_KEYS.has(key) && Number.isInteger(item)) {
        out[key] = fn(item as number);
        changed = true;
      } else {
        const next = walkBlocks(item, fn);
        changed ||= next.changed;
        out[key] = next.value;
      }
    }
    return { value: changed ? out : value, changed };
  }
  return { value, changed: false };
}

function translateJson(text: string, fn: ((n: number) => number) | null): string {
  if (!fn || !/[{[]/.test(text.trimStart()[0] ?? '') || !/(block|Block)/.test(text)) return text;
  try {
    const result = walkBlocks(JSON.parse(text), fn);
    return result.changed ? JSON.stringify(result.value) : text;
  } catch {
    return text;
  }
}

function convertRow(spec: Pick<TableSpec, 'blockColumns' | 'jsonColumns' | 'table'>, row: Row, t: Translator, direction: 'out' | 'in'): Row {
  const out: Row = {};
  const block = direction === 'out' ? t.blockOut : t.blockIn;
  const book = direction === 'out' ? t.bookOut : t.bookIn;
  for (const [column, raw] of Object.entries(row)) {
    let value = raw;
    if (block && spec.blockColumns?.includes(column) && typeof value === 'number') value = block(value);
    if (typeof value === 'string') {
      if (spec.jsonColumns?.includes(column)) value = translateJson(value, block);
      value = book(value as string);
    }
    if (spec.table === 'run' && column === 'lens_id' && typeof value === 'string') value = direction === 'out' ? t.lensOut(value) : t.lensIn(value);
    out[column] = value;
  }
  return out;
}

export function keyOf(pk: readonly string[], row: Row): string {
  return pk.length === 1 ? String(row[pk[0]!]) : JSON.stringify(pk.map((column) => row[column] ?? null));
}

function selectRows(db: Db, spec: TableSpec, scope: { bookId: string } | null): Row[] {
  const where = scope ? spec.bookWhere : spec.globalWhere;
  if (!where) return [];
  const args = scope ? Array.from({ length: where.split('?').length - 1 }, () => scope.bookId) : [];
  return db.prepare(`SELECT ${spec.columns.map(quote).join(', ')} FROM ${spec.table} WHERE ${where} ORDER BY rowid`).all(...args) as Row[];
}

function blockBase(db: Db, bookId: string): number | null {
  return (db.prepare('SELECT MIN(id) AS id FROM block WHERE book_id = ?').get(bookId) as { id: number | null }).id;
}

function makeTranslator(db: Db, links: BookLinks, bookId: string | null, lenses: Record<string, LensDef>): Translator {
  const base = bookId ? blockBase(db, bookId) : null;
  const lensById = db.prepare('SELECT key, version, name, spec, builtin FROM lens WHERE id = ?');
  const lensByKey = db.prepare('SELECT id FROM lens WHERE key = ? AND version = ?');
  const insertLens = db.prepare('INSERT INTO lens (id, key, version, name, spec, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  return {
    ...bookTranslator(links),
    blockOut: base === null ? null : (id) => id - base + 1,
    blockIn: base === null ? null : (ordinal) => ordinal + base - 1,
    lensOut: (id) => {
      const lens = lensById.get(id) as LensDef | undefined;
      if (!lens) return id;
      const cloud = `ln_${lens.key}_${lens.version}`;
      lenses[cloud] = lens;
      return cloud;
    },
    lensIn: (cloud) => {
      const match = /^ln_(.+)_(\d+)$/.exec(cloud);
      if (!match) return cloud;
      const found = lensByKey.get(match[1], Number(match[2])) as { id: string } | undefined;
      if (found) return found.id;
      const def = lenses[cloud];
      if (!def) return cloud;
      const id = `lens_sync_${createHash('sha256').update(cloud).digest('hex').slice(0, 12)}`;
      insertLens.run(id, def.key, def.version, def.name, def.spec, def.builtin, new Date().toISOString());
      return id;
    },
  };
}

function specsFor(scope: { bookId: string } | null): TableSpec[] {
  return TABLES.filter((spec) => (scope ? spec.bookWhere : spec.globalWhere));
}

function readChapters(db: Db, bookId: string, t: Translator): Row {
  const rows = db.prepare(`SELECT ${CHAPTER_COLUMNS.join(', ')} FROM chapter WHERE book_id = ? ORDER BY ordinal`).all(bookId) as Row[];
  return { rows: rows.map((row) => convertRow({ table: 'chapter', blockColumns: ['start_block', 'end_block'] }, row, t, 'out')) };
}

/** 读本机一个范围，转成云端写法 */
export function readScope(db: Db, links: BookLinks, bookId: string | null): ScopeData {
  const lenses: Record<string, LensDef> = {};
  const t = makeTranslator(db, links, bookId, lenses);
  const scope = bookId ? { bookId } : null;
  const tables: TableRows = {};
  for (const spec of specsFor(scope)) {
    const out: Record<string, Row> = {};
    for (const raw of selectRows(db, spec, scope)) {
      const row = convertRow(spec, raw, t, 'out');
      out[keyOf(spec.pk, row)] = row;
    }
    tables[spec.table] = out;
  }
  if (bookId) {
    // 刚从云端落到本机、还没写回章节的书没有章节：不能让「空章节」在合并里胜出
    const chapters = readChapters(db, bookId, t);
    tables[CHAPTERS] = (chapters.rows as Row[]).length > 0 ? { all: chapters } : {};
  }
  return { tables, lenses };
}

const sameRow = (a: Row, b: Row, columns: readonly string[]): boolean => columns.every((column) => (a[column] ?? null) === (b[column] ?? null));

export interface WriteResult {
  /** 本机写不进去的行（`表\u0000键`）：基线里标成只在云端保留 */
  held: Set<string>;
  written: number;
  deleted: number;
}

/**
 * 把合并结果写回本机：只写与本机不同的行。先删（子表在前），再插入或更新（父表在前）。
 * 调用方负责放进事务。
 */
export function writeScope(db: Db, links: BookLinks, bookId: string | null, merged: TableRows, lenses: Record<string, LensDef>): WriteResult {
  const t = makeTranslator(db, links, bookId, { ...lenses });
  const scope = bookId ? { bookId } : null;
  const specs = specsFor(scope);
  const held = new Set<string>();
  let written = 0;
  let deleted = 0;

  const current = new Map<string, Map<string, Row>>();
  for (const spec of specs) {
    const rows = new Map<string, Row>();
    for (const raw of selectRows(db, spec, scope)) rows.set(keyOf(spec.pk, convertRow(spec, raw, t, 'out')), raw);
    current.set(spec.table, rows);
  }

  for (const spec of [...specs].reverse()) {
    if (spec.table === 'book') continue;
    const wanted = merged[spec.table] ?? {};
    const remove = db.prepare(`DELETE FROM ${spec.table} WHERE ${spec.pk.map((column) => `${quote(column)} = ?`).join(' AND ')}`);
    for (const [key, raw] of current.get(spec.table)!) {
      if (wanted[key]) continue;
      deleted += remove.run(...spec.pk.map((column) => raw[column])).changes;
    }
  }

  for (const spec of specs) {
    const wanted = merged[spec.table] ?? {};
    const existing = current.get(spec.table)!;
    const columns = spec.table === 'artifact' ? spec.columns.filter((column) => column !== 'content') : spec.columns;
    const updates = columns.filter((column) => !spec.pk.includes(column));
    const sql = `INSERT INTO ${spec.table} (${columns.map(quote).join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT (${spec.pk.map(quote).join(', ')}) DO ${spec.immutable || updates.length === 0 ? 'NOTHING' : `UPDATE SET ${updates.map((column) => `${quote(column)} = excluded.${quote(column)}`).join(', ')}`}`;
    const upsert = db.prepare(sql);
    const setContent = spec.table === 'artifact' ? db.prepare('UPDATE artifact SET content = ? WHERE id = ? AND content IS NOT ?') : null;
    for (const [key, cloud] of Object.entries(wanted)) {
      const row = convertRow(spec, cloud, t, 'in');
      const before = existing.get(key);
      if (before && sameRow(before, row, spec.columns)) continue;
      if (before && spec.immutable) { held.add(`${spec.table}\u0000${key}`); continue; }
      try {
        if (spec.table === 'artifact' && !before) {
          db.prepare(`INSERT INTO artifact (${spec.columns.map(quote).join(', ')}) VALUES (${spec.columns.map(() => '?').join(', ')})`).run(...spec.columns.map((column) => row[column] ?? null));
        } else {
          upsert.run(...columns.map((column) => row[column] ?? null));
          setContent?.run(row.content, row.id, row.content);
        }
        written += 1;
      } catch {
        held.add(`${spec.table}\u0000${key}`);
      }
    }
  }

  if (bookId) {
    const wanted = (merged[CHAPTERS]?.all as { rows?: Row[] } | undefined)?.rows;
    if (wanted && wanted.length > 0) {
      const currentChapters = readChapters(db, bookId, t);
      if (JSON.stringify(currentChapters) !== JSON.stringify({ rows: wanted })) {
        db.prepare('DELETE FROM chapter WHERE book_id = ?').run(bookId);
        const insert = db.prepare(`INSERT INTO chapter (book_id, ${CHAPTER_COLUMNS.join(', ')}) VALUES (?, ${CHAPTER_COLUMNS.map(() => '?').join(', ')})`);
        for (const cloud of wanted) {
          const row = convertRow({ table: 'chapter', blockColumns: ['start_block', 'end_block'] }, cloud, t, 'in');
          insert.run(bookId, ...CHAPTER_COLUMNS.map((column) => row[column] ?? null));
        }
        written += wanted.length;
      }
    }
  }
  return { held, written, deleted };
}

/* ---------- 原文：每本书只上传一次 ---------- */

export interface SourceData {
  sha256: string;
  charset: string;
  text: string;
  /** [offset, length, kind]，按 block id 顺序 */
  blocks: Array<[number, number, BlockKind]>;
}

export function readSource(db: Db, bookId: string): SourceData {
  const book = db.prepare('SELECT source_sha256 AS sha, source_charset AS charset FROM book WHERE id = ?').get(bookId) as { sha: string; charset: string };
  const text = (db.prepare('SELECT text FROM content WHERE book_id = ?').get(bookId) as { text: string } | undefined)?.text ?? '';
  const blocks = (db.prepare('SELECT "offset" AS o, length AS l, kind AS k FROM block WHERE book_id = ? ORDER BY id').all(bookId) as Array<{ o: number; l: number; k: BlockKind }>).map((row) => [row.o, row.l, row.k] as [number, number, BlockKind]);
  return { sha256: book.sha, charset: book.charset, text, blocks };
}

/** 分段指纹：两台设备各自导入同一个 TXT 时，分段结果不同就不能自动合并 */
export function layoutHash(db: Db, bookId: string): string {
  const rows = db.prepare('SELECT "offset" AS o, length AS l, kind AS k FROM block WHERE book_id = ? ORDER BY id').all(bookId) as Array<{ o: number; l: number; k: string }>;
  return createHash('sha256').update(JSON.stringify(rows.map((row) => [row.o, row.l, row.k]))).digest('hex').slice(0, 16);
}

/** 云端的书第一次落到本机：书、正文、分段（连同搜索索引）；分析数据随后按合并写回 */
export function materializeBook(repos: Repos, bookId: string, book: Row, source: SourceData): void {
  repos.books.insert({
    id: bookId,
    title: String(book.title),
    sourcePath: null,
    sourceSha256: source.sha256,
    charset: source.charset as never,
    charCount: Number(book.char_count ?? source.text.length),
    importedAt: String(book.imported_at ?? new Date().toISOString()),
  });
  repos.contents.insert(bookId, source.text);
  repos.blocks.insertMany(bookId, source.blocks.map(([offset, length, kind], index) => ({ id: index + 1, offset, length, kind })), source.text);
}
