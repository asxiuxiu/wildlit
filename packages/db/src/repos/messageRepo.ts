import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface MessageRow {
  id: string;
  threadId: string;
  role: 'user' | 'ai';
  authorModel: string | null;
  content: string;
  refs: string;
  status: 'complete' | 'interrupted';
  at: string;
}

interface RawMessageRow {
  id: string;
  thread_id: string;
  role: 'user' | 'ai';
  author_model: string | null;
  content: string;
  refs: string;
  status: 'complete' | 'interrupted';
  at: string;
}

function toMessage(row: RawMessageRow): MessageRow {
  return { id: row.id, threadId: row.thread_id, role: row.role, authorModel: row.author_model, content: row.content, refs: row.refs, status: row.status, at: row.at };
}

/** 消息只增不改（S4 §2.3）：这里没有 update / delete */
export class MessageRepo {
  constructor(private readonly db: Db) {}

  insert(input: { threadId: string; role: 'user' | 'ai'; authorModel?: string | null; content: string; refs?: string; status?: 'complete' | 'interrupted' }): MessageRow {
    const id = `m_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    // 同一线程内按时间严格递增，回复紧跟提问时也不会同时刻
    const last = this.db.prepare('SELECT MAX(at) AS at FROM message WHERE thread_id = ?').get(input.threadId) as { at: string | null };
    let at = new Date().toISOString();
    if (last.at && at <= last.at) at = new Date(new Date(last.at).getTime() + 1).toISOString();
    this.db.prepare('INSERT INTO message (id, thread_id, role, author_model, content, refs, status, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.threadId, input.role, input.authorModel ?? null, input.content, input.refs ?? '[]', input.status ?? 'complete', at);
    return this.get(id)!;
  }

  get(id: string): MessageRow | undefined {
    const row = this.db.prepare('SELECT * FROM message WHERE id = ?').get(id) as RawMessageRow | undefined;
    return row ? toMessage(row) : undefined;
  }

  listByThread(threadId: string): MessageRow[] {
    const rows = this.db.prepare('SELECT * FROM message WHERE thread_id = ? ORDER BY at, rowid').all(threadId) as RawMessageRow[];
    return rows.map(toMessage);
  }
}
