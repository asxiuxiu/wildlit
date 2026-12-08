import type { BlockText, Settings, SettingsPatch, Typography } from '@inkframe/shared';

export interface AppBridge {
  port: number;
  token: string;
  platform?: string;
  pickFile?: () => Promise<string | null>;
  onCoreStatus?: (listener: (state: 'up' | 'down') => void) => () => void;
  restartCore?: () => Promise<{ ok: boolean }>;
  quit?: () => void;
}

declare global {
  interface Window {
    inkframe?: AppBridge;
  }
}

export type { BlockText, Settings, SettingsPatch, Typography };
