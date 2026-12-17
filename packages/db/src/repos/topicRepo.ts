import { TopicSchema, type Topic } from '@inkframe/shared';
import type { Db } from '../driver';

type Row = { content: string };
const decode = (row: Row) => TopicSchema.parse(JSON.parse(row.content));

export class TopicRepo {
  constructor(private readonly db: Db) {}

  list(): Topic[] {
    return (this.db.prepare('SELECT content FROM topic ORDER BY updated_at DESC').all() as Row[]).map(decode);
  }

  get(id: string): Topic | undefined {
    const row = this.db.prepare('SELECT content FROM topic WHERE id=?').get(id) as Row | undefined;
    return row && decode(row);
  }

  save(topic: Topic): Topic | undefined {
    const { id, revision } = topic;
    const updatedAt = new Date().toISOString();
    const next = TopicSchema.parse({ ...topic, revision: revision + 1, updatedAt });
    const data = JSON.stringify(next);
    const changed = revision === 0
      ? this.db.prepare('INSERT OR IGNORE INTO topic SELECT ?,1,?,? WHERE NOT EXISTS (SELECT 1 FROM topic_erasure WHERE id=?)').run(id, data, updatedAt, id)
      : this.db.prepare('UPDATE topic SET revision=revision+1,content=?,updated_at=? WHERE id=? AND revision=?').run(data, updatedAt, id, revision);
    return changed.changes ? next : undefined;
  }

  erase(id: string, revision: number, purge: boolean, clean: (topic: Topic) => boolean) {
    return this.db.transaction(() => {
      if (!this.db.prepare('DELETE FROM topic WHERE id=? AND revision=?').run(id, revision).changes) return false;
      this.db.prepare('INSERT INTO topic_erasure VALUES (?,?)').run(id, Number(purge));
      if (purge) for (const topic of this.list()) {
        if (clean(topic) && !this.save(topic)) throw new Error('关联摘录已变化，请重新确认删除。');
      }
      return true;
    })();
  }
}
