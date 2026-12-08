import type { Repos } from '@inkframe/db';
import type { InspectStore } from './inspectStore';

export interface AppContext {
  repos: Repos;
  inspect: InspectStore;
  /** 章节字数缓存：章节列表是纯读，重切/删书时失效 */
  chapterChars: Map<string, Map<number, number>>;
  dataDir: string;
  token: string;
  version: string;
}
