# Claude Tree

会話をツリー構造で管理するチャットアプリ（自分専用・ローカル実行）。

- 左：会話全体のツリー。ノードをクリックすると、ルート〜そのノードまでの履歴が右に表示される
- 右：選択パスのチャット。そのまま続けると、選択ノードの子として新しい分岐になる
- AI が複数の方向性を示した場合、「提案」ノード（破線）が自動で作られ、クリックで展開できる
- 枝の統合：ツリーで Ctrl+クリックして複数の枝の先端を選び「統合」→ 各枝を要約したうえで1つのドキュメントにまとめる
- Markdown 書き出し：応答ごとの「MD保存」、ヘッダーの「MD出力」（ルート〜選択ノードの会話）

## 前提

- Node.js 24 以上 / pnpm
- [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI がインストール済みで、`claude` コマンドで Pro/Max アカウントにログイン済み
  - 生成は `claude -p` を子プロセスで呼び出して行う（Claude Code の利用枠を消費）
  - サブスクリプション認証を使うため、**自分専用での利用に限る**（他人に公開・配布する場合は API キー方式に切り替えること）

## 起動

```sh
pnpm install
pnpm dev
```

ブラウザで http://localhost:5173 を開く。

Claude の利用枠を使わずに画面を試すときは、偽物の AI で起動する。

```sh
pnpm dev:fake
```

## テスト

```sh
pnpm check      # 型・書き方・テストをまとめて確認
pnpm test:e2e   # 画面の自動テスト（Microsoft Edge を使う）
```

| 環境変数         | 既定値                | 説明                                                      |
| ---------------- | --------------------- | --------------------------------------------------------- |
| `CLAUDE_BIN`     | `claude`              | Claude Code CLI のパス                                    |
| `PORT`           | `8787`                | API サーバーのポート                                      |
| `LLM_PROVIDER`   | （なし）              | `fake` にすると偽物の AI を使う（`pnpm dev:fake` と同じ） |
| `CLAUDE_TREE_DB` | `data/claude-tree.db` | 会話データの保存先。`:memory:` でメモリ上の使い捨て       |

## 構成

```
apps/server   Hono + node:sqlite。CLI 呼び出しと SSE ストリーミング
apps/web      React + Vite + React Flow（dagre で自動レイアウト）
packages/shared  サーバー・フロント共通の型
data/         SQLite DB（git 管理外）
```

- 会話の正は DB。生成のたびに「ルート→対象ノード」のパスをプロンプトに直列化し、CLI をステートレスに呼ぶ
- 応答末尾の `<meta>{...}</meta>` から、ツリー表示用の概要と分岐の提案を取り出す（`apps/server/src/prompt.ts`）
- LLM 呼び出しは `LlmProvider`（`apps/server/src/llm/provider.ts`）で抽象化しているので、API 版への差し替えはここに実装を足す
