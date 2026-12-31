import { defineConfig } from '@playwright/test';

// 画面の自動テスト（Playwright）の設定。`pnpm test:e2e` で実行する。
// - ブラウザは PC に入っている Microsoft Edge を使う（ブラウザ本体のダウンロードが不要）
// - テスト専用のサーバーを、偽物の AI・メモリ上の使い捨て DB・普段と別のポートで起動する
//   （本物の Claude の利用枠も、本物の会話データも使わない。pnpm dev ともぶつからない）

const API_PORT = 8797;
const WEB_PORT = 5179;

export default defineConfig({
  testDir: 'e2e',
  // 全テストで同じサーバーを使うので、1つずつ順番に実行する
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    channel: 'msedge',
    // 失敗したときだけ、原因を調べるための記録を残す（test-results/ に保存）
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node --disable-warning=ExperimentalWarning apps/server/src/index.ts --fake-llm',
      url: `http://127.0.0.1:${API_PORT}/api/conversations`,
      env: { PORT: String(API_PORT), CLAUDE_TREE_DB: ':memory:', FAKE_DELAY_MS: '10' },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @claude-tree/web exec vite',
      url: `http://localhost:${WEB_PORT}`,
      env: { WEB_PORT: String(WEB_PORT), API_PORT: String(API_PORT) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
