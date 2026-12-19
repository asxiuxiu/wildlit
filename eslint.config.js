const tseslint = require('typescript-eslint');

/**
 * 分层边界用 no-restricted-imports 表达：比 boundaries 插件的配置面更小，
 * 效果一样——core 里出现 node:fs 会直接报错。
 */
module.exports = tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/*.d.ts',
      'e2e/.artifacts/**',
      'coverage/**',
      '.tmpdata/**',
      'test-results/**',
      'release/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['eslint.config.js', 'e2e/**/*.ts', '**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*', 'fs', 'fs/*', 'net', 'http', 'https', 'electron', 'child_process', 'path'],
              message: 'core 是纯领域层，禁止 I/O 与路径依赖（G1）',
            },
            {
              group: ['@inkframe/db', '@inkframe/server', '@inkframe/agent', 'better-sqlite3'],
              message: 'core 不得依赖任何上层实现（G1）',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@inkframe/*', 'node:*', 'fs', 'net', 'electron'],
              message: 'shared 只放契约，依赖仅限 zod',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/db/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@inkframe/server', '@inkframe/agent', '@inkframe/mcp'],
              message: 'db 不得反向依赖上层（G1）',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/renderer/**/*.ts', 'apps/renderer/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'node:*',
                'fs',
                'path',
                'electron',
                '@inkframe/core',
                '@inkframe/db',
                '@inkframe/server',
                'better-sqlite3',
              ],
              message: '渲染层只能经本地服务取数据（G2）',
            },
          ],
        },
      ],
    },
  },
);
