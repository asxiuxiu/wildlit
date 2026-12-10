import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 整轮 e2e 只等一次系统主密钥落盘：启动一次桌面应用的「只预热密钥」模式，拿到 Local State，
 * 之后每个用例的新 profile 都复制它（apps/desktop/src/main.ts），保存 API Key 不用各等 10 秒。
 */
export default async function globalSetup(): Promise<void> {
  if (process.platform !== 'win32' || process.env.INKFRAME_E2E_LOCAL_STATE) return;
  const electron = require('electron') as unknown as string;
  const profile = mkdtempSync(join(tmpdir(), 'inkframe-e2e-keys-'));
  const main = resolve(__dirname, '..', 'apps', 'desktop', 'dist', 'main.js');
  await new Promise<void>((done) => {
    const child = spawn(electron, [main], { env: { ...process.env, INKFRAME_USER_DATA: profile, INKFRAME_WARM_SECRETS_ONLY: '1', INKFRAME_BACKGROUND_WINDOW: '1' }, stdio: 'ignore' });
    const timer = setTimeout(() => { child.kill(); done(); }, 40_000);
    child.on('exit', () => { clearTimeout(timer); done(); });
  });
  const localState = join(profile, 'Local State');
  if (existsSync(localState)) process.env.INKFRAME_E2E_LOCAL_STATE = localState;
}
