import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/** 真实模型跑测：只跑 *.real.test.ts，本机没有 dev key 或真实书时自动跳过 */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['packages/*/test/**/*.real.test.ts'],
    exclude: ['**/node_modules/**'],
    testTimeout: 15 * 60_000,
  },
});
