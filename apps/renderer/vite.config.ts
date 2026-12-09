import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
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
    port: 5273,
    strictPort: true,
  },
});
