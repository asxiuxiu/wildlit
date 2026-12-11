import type { Repos } from '@inkframe/db';
import type { InspectStore } from './inspectStore';
import type { SyncService } from './sync/service';

export interface AppContext {
  repos: Repos;
  inspect: InspectStore;
  /** 章节字数缓存：章节列表是纯读，重切/删书时失效 */
  chapterChars: Map<string, Map<number, number>>;
  dataDir: string;
  /** 备份、导出、恢复都在工作区之外：删掉工作区后备份还在 */
  backupDir: string;
  exportDir: string;
  restoreDir: string;
  token: string;
  version: string;
  /** 多设备同步；维护模式与部分测试里没有 */
  sync?: SyncService;
}
