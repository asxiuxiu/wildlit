import { randomUUID } from 'node:crypto';
import { type BookIndex, BookIndexSchema, DialogueSchema, MaterialSchema, REFLECTION_KINDS, REFLECTION_ORIGINS, ReflectionInputSchema, type Dialogue, type Material, type MaterialKind, type Reflection, type ReflectionInput } from '@inkframe/shared';
import type { Db } from '../driver';

type Row = { id: string; revision: number; content: string; updated_at: string };
function read(row: Row): Reflection {
  return { ...ReflectionInputSchema.parse(JSON.parse(row.content)), id: row.id, revision: row.revision, updatedAt: row.updated_at };
}

function summary(note: Reflection): Material {
  return {
    kind: 'reflection', id: note.id, title: note.title, stamp: String(note.revision),
    attribution: REFLECTION_KINDS[note.kind] + ' · ' + REFLECTION_ORIGINS[note.origin] + ' · 第 ' + note.revision + ' 版',
    excerpt: [note.body, note.exception && '疑问或例外：' + note.exception, note.application && '创作：' + note.application].filter(Boolean).join('\n').slice(0, 1200),
  };
}

// 仅查作者可见的文字。按材料种类查询，按原始 id 回查，不依赖快照里的跳转地址。
const queries = {
  method: `SELECT id, name title, claim_md || char(10) || explanation || char(10) || '不适用：' || not_when excerpt,
    '我的方法' attribution, updated_at stamp FROM method WHERE deleted_at IS NULL`,
  conclusion: `SELECT c.id, n.title, c.body_md excerpt, b.title || ' · 我的结论' attribution, c.at stamp,
    n.id nodeId, n.run_id runId, b.id bookId FROM conclusion c JOIN node n ON n.id=c.target_id JOIN book b ON b.id=n.book_id
    WHERE c.target_kind='node' AND c.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM conclusion newer WHERE newer.supersedes=c.id)`,
  node: `SELECT n.id, n.title, n.summary || coalesce(char(10) || json_extract(n.attrs,'$.alternative'),'') ||
    coalesce(char(10) || (SELECT '原文 · ' || quote FROM evidence WHERE node_id=n.id AND removed_at IS NULL AND status='resolved' AND block_id IS NOT NULL ORDER BY created_at LIMIT 1),'') excerpt,
    b.title || CASE WHEN n.origin='ai' THEN ' · AI 拆书' ELSE ' · 我的卡片' END ||
    CASE WHEN n.incomplete=1 THEN ' · 未完成' WHEN n.review='confirmed' THEN ' · 已确认' ELSE ' · 待核对' END attribution,
    coalesce(n.updated_at,n.created_at) stamp, n.id nodeId, n.run_id runId, b.id bookId
    FROM node n JOIN book b ON b.id=n.book_id`,
  review: `SELECT a.id, e.title, a.review excerpt, '我的复盘 · 第 ' || a.round || ' 轮' attribution,
    a.reviewed_at stamp, e.id exerciseId FROM attempt a JOIN exercise e ON e.id=a.exercise_id WHERE length(trim(a.review))>0`,
} as const;

export class ReflectionRepo {
  constructor(private readonly db: Db) {}

  get(id: string): Reflection | undefined {
    const row = this.db.prepare('SELECT * FROM reflection WHERE id=?').get(id) as Row | undefined;
    return row && read(row);
  }

  list(limit = -1): Reflection[] {
    return (this.db.prepare('SELECT * FROM reflection ORDER BY updated_at DESC LIMIT ?').all(limit) as Row[]).map(read);
  }

  bookIndex(bookId: string): BookIndex {
    const notes = this.db.prepare(`SELECT id, json_extract(content, '$.title') title, updated_at updatedAt
      FROM reflection r WHERE EXISTS (SELECT 1 FROM json_each(r.content, '$.connections')
        WHERE value ->> 'bookId' = ?) ORDER BY updated_at DESC`).all(bookId);
    const discussions = this.db.prepare(`SELECT n.id nodeId, n.run_id runId, n.title, COUNT(m.id) messages, MAX(m.at) at
      FROM node n JOIN thread t ON t.book_id=n.book_id AND t.target_kind='node' AND t.target_id=n.id
      JOIN message m ON m.thread_id=t.id WHERE n.book_id=? GROUP BY n.id ORDER BY at DESC`).all(bookId);
    // 同词可能有不同语境，保留每个来源节点。只有已定位的原句才作为摘录展示。
    const terms = this.db.prepare(`SELECT n.id nodeId, n.run_id runId, n.title term,
      COALESCE(n.attrs ->> 'category', '') category, COALESCE(n.attrs ->> 'context', '') context,
      COALESCE(n.attrs ->> 'usage', '') usage, e.quote, c.ordinal chapter FROM node n
      LEFT JOIN evidence e ON e.id=(SELECT id FROM evidence WHERE node_id=n.id AND removed_at IS NULL
        AND status='resolved' AND block_id IS NOT NULL AND instr(quote,n.title)>0 ORDER BY created_at LIMIT 1)
      LEFT JOIN chapter c ON c.book_id=n.book_id AND e.block_id BETWEEN c.start_block AND c.end_block
      WHERE n.book_id=? AND n.type='language_example' ORDER BY c.ordinal, e.block_id, n.created_at`).all(bookId);
    const topics = this.db.prepare(`SELECT id,json_extract(content,'$.title') title,updated_at updatedAt FROM topic t
      WHERE json_extract(content,'$.purpose')='collect' AND EXISTS (
        SELECT 1 FROM json_each(t.content,'$.turns') r,json_each(r.value,'$.sources') s WHERE s.value ->> 'bookId' = ?
      ) ORDER BY updated_at DESC`).all(bookId) as {id:string;title:string;updatedAt:string}[];
    return BookIndexSchema.parse({ notes: [...topics.map(t => ({ ...t,topic:true })),...notes], discussions, terms });
  }

  related(id: string): Material[] {
    const rows = this.db.prepare(`SELECT * FROM reflection WHERE EXISTS (
      SELECT 1 FROM json_each(content, '$.connections') WHERE value ->> 'kind' = 'reflection' AND value ->> 'id' = ?
    ) ORDER BY updated_at DESC`).all(id) as Row[];
    return rows.map(row => summary(read(row)));
  }

  history(id: string): Reflection[] {
    return (this.db.prepare('SELECT reflection_id id, revision, content, updated_at FROM reflection_revision WHERE reflection_id=? ORDER BY revision DESC').all(id) as Row[]).map(read);
  }

  save(input: ReflectionInput, id: string = randomUUID(), revision = 0) {
    const now = new Date().toISOString();
    const content = JSON.stringify(input);
    return this.db.transaction(() => {
      const saved = revision
        ? this.db.prepare('UPDATE reflection SET revision=revision+1,content=?,updated_at=? WHERE id=? AND revision=?').run(content, now, id, revision)
        : this.db.prepare('INSERT INTO reflection(id,revision,content,updated_at) VALUES (?,1,?,?)').run(id, content, now);
      if (!saved.changes) return undefined;
      this.db.prepare('INSERT INTO reflection_revision(reflection_id,revision,content,updated_at) VALUES (?,?,?,?)').run(id, revision + 1, content, now);
      return this.get(id);
    })();
  }

  remove(id: string, revision: number) {
    return this.db.prepare('DELETE FROM reflection WHERE id=? AND revision=?').run(id, revision).changes > 0;
  }

  dialogue(id: string): Dialogue[] {
    const rows = this.db.prepare('SELECT payload FROM reflection_dialogue WHERE reflection_id=? ORDER BY at, id').all(id) as { payload: string }[];
    return rows.map(row => DialogueSchema.parse(JSON.parse(row.payload)));
  }

  append(id: string, turn: Dialogue) {
    return this.db.prepare('INSERT INTO reflection_dialogue(id,reflection_id,payload,at) SELECT ?,id,?,? FROM reflection WHERE id=? AND revision=?')
      .run(turn.id, JSON.stringify(turn), turn.at, id, turn.revision).changes > 0;
  }

  material(kind: MaterialKind, id: string): Material | undefined {
    if (kind === 'passage') return undefined;
    if (kind === 'reflection') {
      const note = this.get(id);
      return note && summary(note);
    }
    const item = this.db.prepare(`SELECT * FROM (${queries[kind]}) WHERE id=?`).get(id) as Omit<Material, 'kind'> | undefined;
    return item && { ...item, kind, title: item.title.slice(0, 200), excerpt: item.excerpt.slice(0, 1200), attribution: item.attribution.slice(0, 240) };
  }

  search(text: string, filter?: MaterialKind): Material[] {
    const terms = [...new Set(text.trim().toLowerCase().split(/[\s,，。！？、；]+/u).filter(Boolean))].slice(0, 8);
    const result: Material[] = [];
    if (!filter || filter === 'reflection') {
      for (const note of this.list(terms.length ? -1 : 40)) {
        const item = summary(note);
        const body = [note.title, note.body, note.exception, note.application, item.attribution, ...note.tags, ...note.connections.flatMap(link => [link.title, link.attribution, link.excerpt])].join(' ').toLowerCase();
        if (!terms.length || terms.some(term => body.includes(term))) result.push(item);
        if (result.length >= 40) break;
      }
    }
    if (!filter || filter === 'passage') {
      const where = terms.length ? 'AND (' + terms.map(() => "instr(lower((j.value ->> 'title') || ' ' || (j.value ->> 'excerpt') || ' ' || (j.value ->> 'attribution')), ?) > 0").join(' OR ') + ')' : '';
      const rows = this.db.prepare(`SELECT j.value AS passage, max(r.updated_at) AS saved
        FROM reflection r, json_each(r.content, '$.connections') j JOIN book b ON b.id = j.value ->> 'bookId'
        WHERE j.value ->> 'kind' = 'passage' ${where}
        GROUP BY j.value ->> 'bookId', j.value ->> 'stamp', j.value ->> 'excerpt'
        ORDER BY saved DESC LIMIT 40`).all(...terms) as { passage: string }[];
      for (const row of rows) result.push(MaterialSchema.parse(JSON.parse(row.passage)));
    }
    for (const kind of Object.keys(queries) as Array<keyof typeof queries>) {
      if (kind === 'review' || (filter && filter !== kind)) continue;
      const where = terms.length ? 'WHERE ' + terms.map(() => "instr(lower(title || ' ' || excerpt || ' ' || attribution), ?) > 0").join(' OR ') : '';
      const rows = this.db.prepare(`SELECT * FROM (${queries[kind]}) ${where} ORDER BY stamp DESC LIMIT 40`).all(...terms) as Omit<Material, 'kind'>[];
      for (const item of rows) result.push({ ...item, kind, title: item.title.slice(0, 200), excerpt: item.excerpt.slice(0, 1200), attribution: item.attribution.slice(0, 240) });
    }
    return result;
  }
}
