import { defineConfig, searchForWorkspaceRoot } from 'vite';
import plugin from '@vitejs/plugin-vue';
import { messageServer } from './message-server';

// /api 保留給原始商品 API；訊息分頁與 SSE 由 messageServer 外掛直接處理。
const proxy = { '/api': 'http://127.0.0.1:3001' };
export default defineConfig({
  plugins: [plugin(), messageServer()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy,
    fs: { allow: [searchForWorkspaceRoot(process.cwd())] },
  },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
});
