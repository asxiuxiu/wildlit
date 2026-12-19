import {
  conversationHit, matchesTrail, matchReason, TopicDirectorySchema, TopicExcerptsSchema, TopicSchema, unverifiedRecallTurns,
  type Topic, type TopicDirectory, type TopicDirectoryEntry, type TopicDirectoryQuery,
  type TopicExcerptQuery, type TopicExcerpts, type TopicMemory, type TopicReminder,
} from '@inkframe/shared';
import type { Db } from '../driver';

type Row = { content: string };
const decode = (row: Row) => TopicSchema.parse(JSON.parse(row.content));
const directoryFields = `id, revision, updated_at AS updatedAt, json_extract(content,'$.title') AS title,
  json_extract(content,'$.archived') AS archived, json_extract(content,'$.paused') AS paused,
  json_extract(content,'$.purpose') AS purpose, json_array_length(content,'$.branches') AS branchCount`;
// 先按 UUID 排除不可能引用该话题的记录，再在结构化字段里核对。旧导入可将 UUID 写成 JSON 转义。
const possibleReference = "(instr(content, ?) > 0 OR instr(content, '\\u') > 0)";
// 和 topic_recall_active 的条件保持一致。读取范围无需解码对话正文。
const activeRecall = `json_extract(content,'$.archived')=0 AND json_extract(content,'$.paused')=0
  AND json_extract(content,'$.purpose')='collect'`;

function linked(topic:Topic, id:string) {
  return [topic, ...topic.syncConflicts ?? []].some(version => version.turns.some(turn => turn.recalled?.some(r => r.topicId === id) ||
    turn.recallDependencies?.some(r => r.topicId === id) ||
    turn.sources.some(s => s.kind === 'topic' && (s.id === id || s.roots?.includes(id)))));
}

export class TopicRepo {
  constructor(private readonly db: Db) {}

  list(): Topic[] {
    return (this.db.prepare('SELECT content FROM topic ORDER BY updated_at DESC').all() as Row[]).map(decode);
  }

  directory(input:TopicDirectoryQuery, recall:string[] = [], scanLimit = Infinity):TopicDirectory {
    const { cursor, limit = 40, scope = 'active', purpose, planId, linkedTo, search = 'title' } = input;
    const q = input.query?.trim().toLocaleLowerCase();
    const filters:string[] = [];
    const args:string[] = [];
    if (cursor) { filters.push('(updated_at,id) < (?,?)'); args.push(cursor.updatedAt,cursor.id); }
    if (scope === 'active') filters.push("json_extract(content,'$.archived')=0");
    if (scope === 'archived') filters.push("json_extract(content,'$.archived')=1");
    if (scope === 'recall') {
      // 允许撤销已归档或已转为构思的话题。白名单只能来自本机设置。
      filters.push(`((json_extract(content,'$.archived')=0 AND json_extract(content,'$.purpose')='collect')
        OR id IN (SELECT value FROM json_each(?)))`);
      args.push(JSON.stringify(recall));
    }
    if (purpose) { filters.push("json_extract(content,'$.purpose')=?"); args.push(purpose); }
    if (planId) { filters.push("json_extract(content,'$.planId')=?"); args.push(planId); }
    if (linkedTo) { filters.push(possibleReference); args.push(linkedTo); }
    const body = !!linkedTo || (!!q && search !== 'title');
    const sql = `SELECT ${directoryFields}${body ? ',content' : ''} FROM topic INDEXED BY topic_directory
      ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''} ORDER BY updated_at DESC, id DESC`;
    const items:TopicDirectoryEntry[] = [];
    const counts = input.countIdeas ? this.db.prepare(`SELECT json_extract(value,'$.kind') AS kind, count(*) AS amount
      FROM topic, json_each(topic.content,'$.ideas') WHERE topic.id=?
        AND json_extract(value,'$.state') NOT IN ('wrong','parked') GROUP BY kind`) : undefined;
    // 目录查询只访问覆盖索引。只有主动搜正文或检查删除关联时才按需读内容。
    // 迭代而非 all，找到下一页首条立即停止。标题与内容采用相同的 Unicode 大小写匹配。
    let scanned = 0;
    let last:TopicDirectory['next'];
    for (const row of this.db.prepare(sql).iterate(...args) as Iterable<TopicDirectoryEntry & {content?:string}>) {
      if (body && last && scanned >= scanLimit) return TopicDirectorySchema.parse({items,next:last});
      last = {id:row.id,updatedAt:row.updatedAt};
      scanned++;
      const {content, ...meta} = row;
      const entry = { ...meta, archived:!!meta.archived, paused:!!meta.paused };
      const topic:Topic | undefined = content ? JSON.parse(content) : undefined;
      if (linkedTo && (!topic || !linked(topic,linkedTo))) continue;
      if (q) {
        if (topic && search === 'trail') {
          if (!matchesTrail(topic,q)) continue;
        } else {
          if (topic && search === 'conversation') entry.hit = conversationHit(topic,q);
          if (!entry.hit && !meta.title.toLocaleLowerCase().includes(q)) continue;
        }
      }
      if (items.length === limit) {
        const { updatedAt, id } = items[items.length-1]!;
        return TopicDirectorySchema.parse({ items, next:{updatedAt,id} });
      }
      if (counts) entry.ideaCounts = Object.fromEntries((counts.all(entry.id) as Array<{kind:string; amount:number}>)
        .map(({kind,amount}) => [kind,amount]));
      items.push(entry);
    }
    return TopicDirectorySchema.parse({items});
  }

  excerpts({kind,query,current,cursor}:TopicExcerptQuery, scanLimit = Infinity):TopicExcerpts {
    const personal = kind === 'inspiration';
    const q = query.trim();
    const filters = ['id<>?'];
    const args = [current ?? ''];
    if (cursor) { filters.push('(updated_at,id) <= (?,?)'); args.push(cursor.updatedAt,cursor.id); }
    if (personal) filters.push("json_extract(content,'$.purpose')='collect' AND json_extract(content,'$.archived')=0");
    const rows = this.db.prepare(`SELECT id, updated_at AS updatedAt, content FROM topic INDEXED BY topic_directory
      WHERE ${filters.join(' AND ')} ORDER BY updated_at DESC, id DESC`).iterate(...args) as Iterable<Row & {id:string;updatedAt:string}>;
    const items:TopicExcerpts['items'] = [];
    let scanned = 0;
    for (const {id,updatedAt,content} of rows) {
      if (scanned++ >= scanLimit) return TopicExcerptsSchema.parse({items,next:{id,updatedAt,position:0}});
      const {title,purpose,revision,turns,ideas}:Topic = JSON.parse(content);
      const topic = {id,title,purpose,revision};
      const skip = personal ? new Set(ideas.filter(i => i.blocked || i.check || i.state === 'wrong').flatMap(i => i.turns)) : undefined;
      const start = cursor?.id === id ? cursor.position : 0;
      const size = turns.length + (personal ? 0 : ideas.length);
      let originals:Map<string,string> | undefined;
      for (let position=start; position<size; position++) {
        const turn = turns[personal ? turns.length-1-position : position];
        const idea = ideas[position-turns.length];
        if (turn?.cleared || (idea && idea.state !== 'kept' && idea.state !== 'decided')) continue;
        // 构思里「只记下」会生成同文的作者卡。优先回到那一轮，保留改写、摘句和不同署名。
        if (idea?.origin === 'author' && idea.turns.length === 1) {
          originals ??= new Map(turns.filter(t => !t.cleared).map(t => [t.id,t.message]));
          if (originals.get(idea.turns[0]!) === idea.body) continue;
        }
        if (personal && (turn.excluded || turn.studioNote || skip?.has(turn.id) ||
            (turn.sources.length && (turn.chat || turn.sources.some(s => s.kind !== 'passage'))))) continue;
        const name = idea ? {author:'我',ai:'AI 最先提出',source:'引用'}[idea.origin]
          : personal && turn.sources.length ? '阅读时的念头' : '我的原话';
        const body = personal ? turn.message : (idea?.body ?? turn.message).slice(0,1200);
        if (!body.trim() || (q && !(personal ? matchReason(q,name+' '+body) : (title+body).includes(q)))) continue;
        if (items.length === 20) return TopicExcerptsSchema.parse({items,next:{id,updatedAt,position}});
        items.push({topic, id:idea?.id ?? turn.id, origin:idea?.origin, name, at:turn?.at ?? updatedAt, body});
      }
    }
    return TopicExcerptsSchema.parse({items});
  }

  activeRecallIds():Iterable<string> {
    return this.db.prepare(`SELECT id FROM topic INDEXED BY topic_recall_active WHERE ${activeRecall}`)
      .pluck().iterate() as Iterable<string>;
  }

  isRecallActive(id:string):boolean {
    return !!this.db.prepare(`SELECT 1 FROM topic INDEXED BY topic_recall_active WHERE ${activeRecall} AND id=?`).get(id);
  }

  recallCount(ids:string[], current:string):number {
    if (!ids.length) return 0;
    return this.db.prepare(`SELECT count(*) FROM topic INDEXED BY topic_recall_active
      WHERE ${activeRecall} AND id<>? AND id IN (SELECT value FROM json_each(?))`)
      .pluck().get(current,JSON.stringify(ids)) as number;
  }

  reminders(memory:TopicMemory):TopicReminder[] {
    if (!memory.enabled || !memory.allowed.length) return [];
    const result:TopicReminder[] = [];
    const hidden = new Set(memory.hidden);
    const rows = this.db.prepare(`SELECT content FROM topic WHERE id IN (SELECT value FROM json_each(?))
      AND json_extract(content,'$.archived')=0 AND json_array_length(content,'$.ideas')>0
      ORDER BY updated_at DESC, id DESC`).iterate(JSON.stringify(memory.allowed)) as Iterable<Row>;
    for (const row of rows) {
      const {id,title,purpose,revision,turns,ideas} = decode(row);
      const uncertain = unverifiedRecallTurns(turns);
      const eligible = new Set(turns.filter(t => !uncertain.has(t.id) && !t.cleared && !t.excluded && !t.sources.length &&
        !t.recalled?.length && !t.recallDependencies?.length).map(t => t.id));
      for (const idea of ideas) {
        if (idea.state === 'kept' && !idea.check && !idea.blocked && !hidden.has(idea.id) && idea.turns.every(t => eligible.has(t))) {
          result.push({ topic:{id,title,purpose,revision}, idea:{id:idea.id,body:idea.body,origin:idea.origin} });
        }
      }
    }
    return result;
  }

  get(id: string): Topic | undefined {
    const row = this.db.prepare('SELECT content FROM topic WHERE id=?').get(id) as Row | undefined;
    return row && decode(row);
  }

  private referringIds(id:string) {
    return this.db.prepare(`SELECT id FROM topic WHERE id<>? AND ${possibleReference}`).pluck().all(id,id) as string[];
  }

  referencedItems(id:string) {
    const items = new Set<string>();
    for (const otherId of this.referringIds(id)) {
      const topic = this.get(otherId);
      if (!topic) continue;
      for (const version of [topic,...topic.syncConflicts ?? []]) {
        for (const turn of version.turns) for (const source of turn.sources) {
          if (source.kind === 'topic' && source.id === id) items.add(source.item);
        }
      }
    }
    return items;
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
      if (purge) for (const otherId of this.referringIds(id)) {
        const topic = this.get(otherId);
        if (topic && clean(topic) && !this.save(topic)) throw new Error('关联摘录已变化，请重新确认删除。');
      }
      return true;
    })();
  }
}
