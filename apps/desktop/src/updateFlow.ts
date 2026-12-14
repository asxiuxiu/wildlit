export type Mode = 'manual' | 'notify' | 'auto';
type Phase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';
export interface UpdateStatus {
  mode: Mode;
  phase: Phase;
  version?: string;
  percent?: number;
  message?: string;
}

export function isMode(value: unknown): value is Mode {
  return value === 'manual' || value === 'notify' || value === 'auto';
}

export function createUpdateFlow(mode: Mode, actions: {
  check: () => Promise<string | null>;
  download: () => Promise<string[]>;
  verify: (file: string) => Promise<void>;
  confirm: () => Promise<boolean>;
  backup: () => Promise<void>;
  install: () => void;
  persist: (mode: Mode) => void;
}) {
  const state: UpdateStatus = { mode, phase: 'idle' };
  let file: string | undefined;
  let busy = false;
  function fail(message: string) {
    state.phase = 'error';
    state.message = message;
    file = undefined;
  }
  async function run(action: unknown) {
    if (busy || state.phase === 'installing') return;
    busy = true;
    let error = '无法保存更新偏好。';
    try {
      if (isMode(action)) {
        actions.persist(action);
        state.mode = action;
        if (action === 'manual' || state.phase === 'ready') return;
        action = 'check';
      }
      if (action === 'check' && state.phase !== 'ready') {
        error = '检查失败，请检查网络或稍后重试。';
        Object.assign(state, { phase: 'checking', message: undefined, version: undefined, percent: undefined });
        const version = await actions.check();
        if (!version) { state.phase = 'latest'; return; }
        state.version = version;
        state.phase = 'available';
        if (state.mode === 'auto') action = 'download';
      }
      if (action === 'download' && state.phase === 'available') {
        error = '下载或校验失败，未安装。请重新检查更新。';
        state.phase = 'downloading';
        const files = await actions.download();
        if (files.length !== 1 || !files[0]) throw new Error();
        await actions.verify(files[0]);
        file = files[0];
        state.phase = 'ready';
      } else if (action === 'install' && state.phase === 'ready' && file) {
        error = '无法确认安装，已取消更新。';
        if (!await actions.confirm()) return;
        state.phase = 'installing';
        error = '工作区备份失败，已停止安装。请检查备份目录与剩余空间。';
        await actions.backup();
        error = '安装包校验或启动失败，请重新检查更新。';
        await actions.verify(file);
        actions.install();
      }
    } catch { fail(error); }
    finally { busy = false; }
  }
  return { state, run, fail };
}
