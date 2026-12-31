import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// ポート番号は環境変数で変えられる（画面の自動テストが、普段の pnpm dev とぶつからないようにするため）
const webPort = Number(process.env.WEB_PORT ?? 5173);
const apiPort = Number(process.env.API_PORT ?? 8787);

export default defineConfig({
  plugins: [react()],
  server: {
    port: webPort,
    strictPort: true,
    proxy: { '/api': `http://127.0.0.1:${apiPort}` },
  },
});
