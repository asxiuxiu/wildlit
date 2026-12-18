import { contextBridge, ipcRenderer } from 'electron';

interface Handshake {
  port: number;
  token: string;
  platform: string;
}

const handshake = ipcRenderer.sendSync('inkframe:handshake') as Handshake;

contextBridge.exposeInMainWorld('inkframe', {
  port: handshake.port,
  token: handshake.token,
  platform: handshake.platform,
  setTitleTheme: (theme: 'dark' | 'light') => ipcRenderer.send('inkframe:title-theme', theme),
  updates: (action?: string) => ipcRenderer.invoke('inkframe:updates', action),
  checkUpdate: () => ipcRenderer.invoke('inkframe:check-update'),
  pickFile: () => ipcRenderer.invoke('inkframe:pick-file') as Promise<string | null>,
  restartCore: () => ipcRenderer.invoke('inkframe:restart-core') as Promise<{ ok: boolean }>,
  onCoreStatus: (listener: (state: 'up' | 'down') => void) => {
    const handler = (_event: unknown, state: 'up' | 'down') => listener(state);
    ipcRenderer.on('inkframe:core-status', handler);
    return () => ipcRenderer.removeListener('inkframe:core-status', handler);
  },
  quit: () => ipcRenderer.send('inkframe:quit'),
  switchWorkspace: (dir: string) => ipcRenderer.invoke('inkframe:switch-workspace', dir) as Promise<{ ok: boolean; message?: string }>,
  modelSkill: () => ipcRenderer.invoke('inkframe:model-skill'),
  showItem: (path: string) => ipcRenderer.invoke('inkframe:show-item', path) as Promise<boolean>,
  pickBackup: () => ipcRenderer.invoke('inkframe:pick-backup') as Promise<string | null>,
  pickImport: () => ipcRenderer.invoke('inkframe:pick-import') as Promise<string | null>,
  openExternal: (url: string) => ipcRenderer.invoke('inkframe:open-external', url) as Promise<boolean>,
  openNews: (url: string, topicId: string, turnId: string) =>
    ipcRenderer.invoke('inkframe:open-news', url, topicId, turnId) as Promise<boolean>,
});
