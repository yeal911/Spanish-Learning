/// <reference types="node" />
// （仅 vite.config.ts 需要 Node 类型读取 process.env；src 内不引入 node 全局类型）
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // shadcn/ui 约定的 `@/` 别名（与 tsconfig paths 保持一致）
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // 开发期把 API 请求代理到本地后端（backend `npm run dev` 默认 3002 端口；
      // 本地改端口时用 VITE_PROXY_TARGET 覆盖，避免代理目标静默错位）
      '/api': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost:3002',
        changeOrigin: true,
      },
    },
  },
});
