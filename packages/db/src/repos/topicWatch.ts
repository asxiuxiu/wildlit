import type { Db } from '../driver';

/** 跟随连接生命周期的变更序号。临时表只记录 ID，事务回滚、整库同步和直接 SQL 写入同样生效。 */
export class TopicWatch {
  private readonly status;
  private readonly changes;
  private readonly item;

  constructor(private readonly db:Db) {
    db.exec(`
      CREATE TEMP TABLE IF NOT EXISTS recall_epoch (seq INTEGER, policy INTEGER, provider INTEGER);
      INSERT INTO recall_epoch SELECT 0,0,0 WHERE NOT EXISTS (SELECT 1 FROM recall_epoch);
      CREATE TEMP TABLE IF NOT EXISTS recall_changed (id TEXT PRIMARY KEY, seq INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS temp.recall_sequence ON recall_changed(seq);
      CREATE TEMP TABLE IF NOT EXISTS recall_receiver (id TEXT PRIMARY KEY, seq INTEGER NOT NULL);
    `);
    for (const action of ['INSERT','UPDATE','DELETE']) {
      const row = action === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`
        CREATE TEMP TRIGGER IF NOT EXISTS recall_topic_${action} AFTER ${action} ON main.topic BEGIN
          UPDATE recall_epoch SET seq=seq+1;
          INSERT INTO recall_changed SELECT ${row}.id,seq FROM recall_epoch WHERE true
            ON CONFLICT(id) DO UPDATE SET seq=excluded.seq;
        END;
        CREATE TEMP TRIGGER IF NOT EXISTS recall_setting_${action} AFTER ${action} ON main.settings
          WHEN ${row}.key='topicMemory' BEGIN UPDATE recall_epoch SET policy=policy+1; END;
        CREATE TEMP TRIGGER IF NOT EXISTS recall_provider_${action} AFTER ${action} ON main.source
          ${action === 'UPDATE' ? 'WHEN OLD.protocol IS NOT NEW.protocol OR OLD.base_url IS NOT NEW.base_url OR OLD.headers IS NOT NEW.headers OR OLD.models IS NOT NEW.models' : ''}
          BEGIN
            UPDATE recall_epoch SET provider=provider+1;
            INSERT INTO recall_receiver SELECT ${row}.id,provider FROM recall_epoch WHERE true
              ON CONFLICT(id) DO UPDATE SET seq=excluded.seq;
          END;
      `);
    }
    this.status = db.prepare('SELECT * FROM recall_epoch');
    this.changes = db.prepare('SELECT id FROM recall_changed WHERE seq>? ORDER BY seq');
    this.item = db.prepare('SELECT seq FROM recall_changed WHERE id=?');
  }

  read() {
    const status = this.status.get() as {seq:number;policy:number;provider:number};
    // 其他连接写入时无法依靠 TEMP 触发器，保守地作废整个内存副本。
    return { ...status, external:this.db.pragma('data_version',{simple:true}) as number };
  }

  changedSince(seq:number) {
    return this.changes.all(seq) as {id:string}[];
  }

  touched(id:string, seq:number) {
    return ((this.item.get(id) as {seq:number}|undefined)?.seq ?? 0) > seq;
  }

  receiverChanged(id:string, seq:number) {
    return !!this.db.prepare('SELECT 1 FROM recall_receiver WHERE id=? AND seq>?').get(id,seq);
  }

  bytes(id:string) {
    return (this.db.prepare('SELECT length(CAST(content AS BLOB)) AS bytes FROM topic WHERE id=?')
      .get(id) as {bytes:number}|undefined)?.bytes ?? 0;
  }
}
