import { defineConfig } from '@playwright/test';

// 桌面应用窗口在屏幕外、不抢焦点地运行（apps/desktop/src/main.ts）；设为 0 可在前台看着跑
process.env.INKFRAME_BACKGROUND_WINDOW ??= '1';

/** 真实模型跑测（界面）：只跑 *.real.spec.ts，本机没有 dev key 或真实书时自动跳过 */
export default defineConfig({
  testDir: './e2e',
  // 整轮只等一次系统主密钥落盘，之后每个用例复制（e2e/globalSetup.ts）
  globalSetup: './e2e/globalSetup.ts',
  testMatch: '**/*.real.spec.ts',
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: 'e2e/.artifacts',
  use: { trace: 'retain-on-failure' },
});
