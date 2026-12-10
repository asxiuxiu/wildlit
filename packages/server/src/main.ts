import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { integrityCheck, openStore } from '@inkframe/db';
import { createApp } from './app';
import { InspectStore } from './inspectStore';
import type { AppContext } from './context';
import { failInterruptedRuns } from './agent/harness/run';

const VERSION = '0.1.0';

export function defaultDataDir(): string {
  if (process.env.INKFRAME_DATA_DIR) return process.env.INKFRAME_DATA_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'inkframe');
  }
  return join(homedir(), '.local', 'share', 'inkframe');
}

export function bootstrap(dataDir = defaultDataDir()): {
  ctx: AppContext;
  server: ReturnType<typeof createApp>;
  close: () => void;
} {
  const repos = openStore(join(dataDir, 'inkframe.db'));
  if (!integrityCheck(repos.db)) {
    throw new Error('数据库完整性检查失败，请从备份恢复或移除损坏的数据库文件');
  }

  failInterruptedRuns(repos);
  repos.practice.failPendingFeedback(JSON.stringify({ code: 'INTERRUPTED', message: '上次生成反馈时应用退出了，可以重试' }));
  repos.methods.failPendingDrafts(JSON.stringify({ code: 'INTERRUPTED', message: '上次生成建议时应用退出了，可以重新请 AI 建议' }));

  const token = process.env.INKFRAME_TOKEN ?? randomBytes(24).toString('hex');
  const inspect = new InspectStore();
  const ctx: AppContext = {
    repos,
    inspect,
    chapterChars: new Map(),
    dataDir,
    token,
    version: VERSION,
  };
  const server = createApp(ctx);

  return {
    ctx,
    server,
    close: () => {
      inspect.dispose();
      server.close();
      repos.db.close();
    },
  };
}

function main(): void {
  let bootstrapped: ReturnType<typeof bootstrap>;
  try {
    bootstrapped = bootstrap();
  } catch (error) {
    console.error('[inkframe] 启动失败：', (error as Error).message);
    process.exitCode = 1;
    return;
  }

  const { ctx, server, close } = bootstrapped;
  server.listen(0, '127.0.0.1', () => {
    const address = server.address() as AddressInfo;
    process.stdout.write(
      `${JSON.stringify({ port: address.port, token: ctx.token, pid: process.pid, version: VERSION })}\n`,
    );
  });

  const shutdown = (): void => {
    close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main();
}
