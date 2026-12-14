import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const resolve = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@inkframe/shared': resolve('./packages/shared/src/index.ts'),
      '@inkframe/core': resolve('./packages/core/src/index.ts'),
      '@inkframe/db': resolve('./packages/db/src/index.ts'),
      '@inkframe/server': resolve('./packages/server/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/desktop/test/**/*.test.ts', 'apps/renderer/test/**/*.test.ts'],
    // 真实模型跑测走 pnpm test:real，不进日常单测
    exclude: ['**/node_modules/**', '**/*.real.test.ts'],
    testTimeout: 120000,
    hookTimeout: 120000,
    pool: 'forks',
    // listen(0) 分到 fetch 禁用的端口时自动换一个
    setupFiles: ['packages/server/test/setup.ts'],
  },
});
