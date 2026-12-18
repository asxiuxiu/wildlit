import type { BlockText, Settings, SettingsPatch, Typography } from '@inkframe/shared';

export interface AppBridge {
  port: number;
  token: string;
  platform?: string;
  setTitleTheme?: (theme: 'dark' | 'light') => void;
  updates?: (action?: 'check' | 'download' | 'install' | 'manual' | 'notify' | 'auto') => Promise<import('../../desktop/src/updateFlow').UpdateStatus | null>;
  checkUpdate?: () => Promise<{ version: string; url: string } | null>;
  pickFile?: () => Promise<string | null>;
  onCoreStatus?: (listener: (state: 'up' | 'down') => void) => () => void;
  restartCore?: () => Promise<{ ok: boolean }>;
  quit?: () => void;
  switchWorkspace?: (dir: string) => Promise<{ ok: boolean; message?: string }>;
  modelSkill?: () => Promise<{ path: string | null; configDir: string }>;
  showItem?: (path: string) => Promise<boolean>;
  pickBackup?: () => Promise<string | null>;
  pickImport?: () => Promise<string | null>;
  openExternal?: (url: string) => Promise<boolean>;
  openNews?: (url: string, topicId: string, turnId: string) => Promise<boolean>;
}

declare global {
  interface Window {
    inkframe?: AppBridge;
  }
}

export type { BlockText, Settings, SettingsPatch, Typography };
