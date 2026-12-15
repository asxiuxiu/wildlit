import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const nonce = crypto.randomUUID().replaceAll('-', '');

export default defineConfig({
  base: './',
  plugins: [
    react(), tailwindcss(),
    {
      name: 'inkframe-dev-refresh',
      apply: 'serve',
      // React Refresh 注入内联模块。仅开发服务器允许，打包页面保持原有 CSP。
      config: () => ({ html: { cspNonce: nonce } }),
      transformIndexHtml: (html) => html.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`),
    },
  ],
  resolve: {
    // shared 的 dist 是 CommonJS，Rollup 无法静态解析其 export *；渲染层直接编译源码
    alias: { '@inkframe/shared': `${import.meta.dirname}/../../packages/shared/src/index.ts` },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome128',
  },
  server: {
    host: '127.0.0.1',
    port: 5273,
    strictPort: true,
  },
});
