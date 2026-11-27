import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 前端跑在 5173,后端跑在 8000;所有 /api 请求经 dev server 代理到后端。
// 生产环境由部署层(如 Nginx)配置同样的反向代理。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: process.env.APP_API_TARGET || 'http://127.0.0.1:8000',
        // Keep Host aligned with the browser's Origin for backend CSRF checks.
        changeOrigin: false,
      },
    },
  },
});
