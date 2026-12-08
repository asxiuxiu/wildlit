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
  pickFile: () => ipcRenderer.invoke('inkframe:pick-file') as Promise<string | null>,
  restartCore: () => ipcRenderer.invoke('inkframe:restart-core') as Promise<{ ok: boolean }>,
  onCoreStatus: (listener: (state: 'up' | 'down') => void) => {
    const handler = (_event: unknown, state: 'up' | 'down') => listener(state);
    ipcRenderer.on('inkframe:core-status', handler);
    return () => ipcRenderer.removeListener('inkframe:core-status', handler);
  },
  quit: () => ipcRenderer.send('inkframe:quit'),
});
