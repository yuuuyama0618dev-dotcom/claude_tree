import { defineConfig } from 'vitest/config';

// テストの設定。`pnpm test` で、リポジトリ内の *.test.ts / *.test.tsx をすべて実行する
export default defineConfig({
  test: {
    include: ['apps/*/src/**/*.test.{ts,tsx}', 'packages/*/src/**/*.test.{ts,tsx}'],
    env: {
      // サーバーの DB をメモリ上の使い捨てにする（本物の data/ を触らない）
      CLAUDE_TREE_DB: ':memory:',
    },
  },
});
