import { randomUUID } from 'node:crypto';
import type { Plan, PlanContent, PlanListItem } from '@inkframe/shared';
import type { Db } from '../driver';

interface PlanRow { id: string; revision: number; content: string; updatedAt: string }

export class PlanRepo {
  constructor(private readonly db: Db) {}

  list(): PlanListItem[] {
    return this.db.prepare("SELECT id, revision, updated_at AS updatedAt, json_extract(content, '$.title') AS title FROM writing_plan ORDER BY updated_at DESC").all() as PlanListItem[];
  }

  get(id: string, revision?: number): Plan | undefined {
    const row = (revision === undefined
      ? this.db.prepare('SELECT id, revision, content, updated_at AS updatedAt FROM writing_plan WHERE id = ?').get(id)
      : this.db.prepare('SELECT plan_id AS id, revision, content, updated_at AS updatedAt FROM writing_plan_revision WHERE plan_id = ? AND revision = ?').get(id, revision)) as PlanRow | undefined;
    return row ? { ...JSON.parse(row.content) as PlanContent, id: row.id, revision: row.revision, updatedAt: row.updatedAt } : undefined;
  }

  save(content: PlanContent, id: string = randomUUID(), revision = 0): Plan | undefined {
    const now = new Date().toISOString();
    const json = JSON.stringify(content);
    return this.db.transaction(() => {
      const success = revision === 0
        ? this.db.prepare('INSERT INTO writing_plan VALUES (?, ?, ?, ?)').run(id, json, 1, now).changes
        : this.db.prepare('UPDATE writing_plan SET content = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?').run(json, revision + 1, now, id, revision).changes;
      if (!success) return undefined;
      this.db.prepare('INSERT INTO writing_plan_revision VALUES (?, ?, ?, ?)').run(id, revision + 1, json, now);
      return { ...content, id, revision: revision + 1, updatedAt: now };
    })();
  }
}
