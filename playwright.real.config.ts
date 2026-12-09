import { defineConfig } from '@playwright/test';

/** 真实模型跑测（界面）：只跑 *.real.spec.ts，本机没有 dev key 或真实书时自动跳过 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.real.spec.ts',
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: 'e2e/.artifacts',
  use: { trace: 'retain-on-failure' },
});
