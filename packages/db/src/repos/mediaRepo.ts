import { MediaAssetSchema, type MediaAsset } from '@inkframe/shared';
import type { Db } from '../driver';

type Row = { content:string };
const read = (row: Row) => MediaAssetSchema.parse(JSON.parse(row.content));

export class MediaRepo {
  constructor(private readonly db: Db) {}

  list(topicId: string) {
    const rows = this.db.prepare('SELECT content FROM media_asset WHERE topic_id=? ORDER BY rowid DESC').all(topicId) as Row[];
    return rows.map(read);
  }

  get(topicId: string, id: string) {
    const row = this.db.prepare('SELECT content,payload FROM media_asset WHERE topic_id=? AND id=?')
      .get(topicId, id) as (Row & { payload:Buffer }) | undefined;
    return row && { asset:read(row), payload:row.payload };
  }

  add(asset: MediaAsset, payload: Buffer) {
    const content = JSON.stringify(MediaAssetSchema.parse(asset));
    this.db.prepare('INSERT INTO media_asset (topic_id,id,content,payload) VALUES (?,?,?,?)')
      .run(asset.topicId,asset.id,content,payload);
    return asset;
  }

  remove(topicId: string, id: string) {
    return this.db.prepare('DELETE FROM media_asset WHERE topic_id=? AND id=?').run(topicId,id).changes > 0;
  }
}
