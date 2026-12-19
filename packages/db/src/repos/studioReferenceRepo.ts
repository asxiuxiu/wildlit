import { STUDIO_REFERENCE_LIMIT, StudioReferenceSchema, type StudioReference } from '@inkframe/shared';
import type { Db } from '../driver';

export class StudioReferenceRepo {
  constructor(private readonly db: Db) {}

  list(topicId: string) {
    const rows = this.db.prepare('SELECT content FROM studio_reference WHERE topic_id=? ORDER BY rowid DESC').all(topicId) as { content:string }[];
    return rows.map(row => StudioReferenceSchema.parse(JSON.parse(row.content)));
  }

  atRevision(topicId: string, id: string, revision: number) {
    const row = this.db.prepare('SELECT content FROM studio_reference WHERE topic_id=? AND id=? AND revision=?')
      .get(topicId,id,revision) as { content:string } | undefined;
    return row && StudioReferenceSchema.parse(JSON.parse(row.content));
  }

  save(topicId: string, item: StudioReference) {
    const { id, revision } = item;
    const createdAt = revision === 0 ? new Date().toISOString() : this.atRevision(topicId,id,revision)?.createdAt;
    const next = { ...item, revision: revision + 1, createdAt };
    const data = JSON.stringify(next);
    const result = revision === 0
      ? this.db.prepare(`INSERT OR IGNORE INTO studio_reference (topic_id, id, revision, content)
          SELECT ?,?,1,? WHERE (SELECT count(*) FROM studio_reference WHERE topic_id=?) < ?`)
        .run(topicId, id, data, topicId, STUDIO_REFERENCE_LIMIT)
      : this.db.prepare('UPDATE studio_reference SET content=?, revision=revision+1 WHERE topic_id=? AND id=? AND revision=?')
        .run(data, topicId, id, revision);
    return result.changes ? next : undefined;
  }

  remove(topicId: string, id: string, revision: number) {
    return this.db.prepare('DELETE FROM studio_reference WHERE topic_id=? AND id=? AND revision=?').run(topicId,id,revision).changes;
  }
}
