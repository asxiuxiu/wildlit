import { openSqlite, type Db } from './driver';
import { migrate } from './migrate';
import { BlockRepo } from './repos/blockRepo';
import { BookRepo } from './repos/bookRepo';
import { ChapterRepo } from './repos/chapterRepo';
import { ContentRepo } from './repos/contentRepo';
import { PositionRepo } from './repos/positionRepo';
import { SearchRepo } from './repos/searchRepo';
import { SettingsRepo } from './repos/settingsRepo';
import { SourceRepo } from './repos/sourceRepo';

export interface Repos {
  db: Db;
  books: BookRepo;
  contents: ContentRepo;
  blocks: BlockRepo;
  chapters: ChapterRepo;
  positions: PositionRepo;
  settings: SettingsRepo;
  search: SearchRepo;
  sources: SourceRepo;
}

export function createRepos(db: Db): Repos {
  return {
    db,
    books: new BookRepo(db),
    contents: new ContentRepo(db),
    blocks: new BlockRepo(db),
    chapters: new ChapterRepo(db),
    positions: new PositionRepo(db),
    settings: new SettingsRepo(db),
    search: new SearchRepo(db),
    sources: new SourceRepo(db),
  };
}

export function openStore(file: string): Repos {
  const db = openSqlite(file);
  migrate(db);
  return createRepos(db);
}

export { openSqlite, transaction, integrityCheck } from './driver';
export type { Db } from './driver';
export { migrate } from './migrate';
export { BookRepo } from './repos/bookRepo';
export type { BookRow } from './repos/bookRepo';
export { ContentRepo } from './repos/contentRepo';
export { BlockRepo } from './repos/blockRepo';
export type { BlockRow } from './repos/blockRepo';
export { ChapterRepo } from './repos/chapterRepo';
export type { ChapterRow } from './repos/chapterRepo';
export { PositionRepo } from './repos/positionRepo';
export type { ReadPosition } from './repos/positionRepo';
export { SettingsRepo } from './repos/settingsRepo';
export { SearchRepo } from './repos/searchRepo';
export type { SearchHit } from './repos/searchRepo';
export { SourceRepo } from './repos/sourceRepo';
export type { SourceRow } from './repos/sourceRepo';
