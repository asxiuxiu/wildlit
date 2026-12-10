import { defineConfig } from '@playwright/test';

// 桌面应用窗口在屏幕外、不抢焦点地运行（apps/desktop/src/main.ts）；设为 0 可在前台看着跑
process.env.INKFRAME_BACKGROUND_WINDOW ??= '1';

export default defineConfig({
  testDir: './e2e',
  // 真实模型跑测走 pnpm test:real
  testIgnore: '**/*.real.spec.ts',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: 'e2e/.artifacts',
  use: {
    trace: 'retain-on-failure',
  },
});
