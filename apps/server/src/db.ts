import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Conversation, NodeStatus, Role, TreeNode } from '@claude-tree/shared';

// 保存先。テストでは CLAUDE_TREE_DB=:memory:（メモリ上の使い捨て DB）を指定し、本物のデータに触れない
const dbPath = process.env.CLAUDE_TREE_DB ?? resolve(import.meta.dirname, '../../../data/claude-tree.db');
if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    summary TEXT,
    status TEXT NOT NULL,
    model TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_nodes_conversation ON nodes(conversation_id);
  CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
`);

// 既存 DB への列追加
const nodeColumns = db
  .prepare('PRAGMA table_info(nodes)')
  .all()
  .map((r) => r.name);
if (!nodeColumns.includes('sources')) db.exec('ALTER TABLE nodes ADD COLUMN sources TEXT');

// サーバー停止で中断された生成はエラー扱いにする
db.exec(`UPDATE nodes SET status = 'error' WHERE status = 'streaming'`);

type Row = Record<string, unknown>;

const toNode = (r: Row): TreeNode => ({
  id: r.id as string,
  conversationId: r.conversation_id as string,
  parentId: (r.parent_id as string | null) ?? null,
  role: r.role as Role,
  content: r.content as string,
  summary: (r.summary as string | null) ?? null,
  status: r.status as NodeStatus,
  model: (r.model as string | null) ?? null,
  sources: r.sources ? (JSON.parse(r.sources as string) as string[]) : null,
  createdAt: r.created_at as number,
});

const toConversation = (r: Row): Conversation => ({
  id: r.id as string,
  title: r.title as string,
  createdAt: r.created_at as number,
  updatedAt: r.updated_at as number,
});

export function listConversations(): Conversation[] {
  return db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC').all().map(toConversation);
}

export function getConversation(id: string): Conversation | undefined {
  const r = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  return r ? toConversation(r) : undefined;
}

export function createConversation(title = '新しい会話'): Conversation {
  const now = Date.now();
  const id = randomUUID();
  db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
    id,
    title,
    now,
    now,
  );
  return getConversation(id)!;
}

export function updateConversation(id: string, patch: { title?: string }): Conversation | undefined {
  if (patch.title !== undefined) {
    db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(patch.title, id);
  }
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), id);
  return getConversation(id);
}

export function deleteConversation(id: string): void {
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
}

export function listNodes(conversationId: string): TreeNode[] {
  return db
    .prepare('SELECT * FROM nodes WHERE conversation_id = ? ORDER BY created_at, rowid')
    .all(conversationId)
    .map(toNode);
}

export function getNode(id: string): TreeNode | undefined {
  const r = db.prepare('SELECT * FROM nodes WHERE id = ?').get(id);
  return r ? toNode(r) : undefined;
}

export function createNode(input: {
  conversationId: string;
  parentId: string | null;
  role: Role;
  content: string;
  status: NodeStatus;
  summary?: string | null;
  model?: string | null;
  sources?: string[] | null;
}): TreeNode {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO nodes (id, conversation_id, parent_id, role, content, summary, status, model, sources, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    input.parentId,
    input.role,
    input.content,
    input.summary ?? null,
    input.status,
    input.model ?? null,
    input.sources ? JSON.stringify(input.sources) : null,
    Date.now(),
  );
  return getNode(id)!;
}

export function updateNode(
  id: string,
  patch: Partial<Pick<TreeNode, 'role' | 'content' | 'summary' | 'status'>>,
): TreeNode {
  const cols = { role: 'role', content: 'content', summary: 'summary', status: 'status' } as const;
  for (const [key, col] of Object.entries(cols)) {
    const value = patch[key as keyof typeof cols];
    if (value !== undefined) db.prepare(`UPDATE nodes SET ${col} = ? WHERE id = ?`).run(value, id);
  }
  return getNode(id)!;
}

/** ルートから指定ノードまでのパス（ルートが先頭） */
export function getPath(nodeId: string): TreeNode[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE path(id, parent_id, depth) AS (
         SELECT id, parent_id, 0 FROM nodes WHERE id = ?
         UNION ALL
         SELECT n.id, n.parent_id, p.depth + 1 FROM nodes n JOIN path p ON n.id = p.parent_id
       )
       SELECT nodes.* FROM path JOIN nodes ON nodes.id = path.id ORDER BY path.depth DESC`,
    )
    .all(nodeId);
  return rows.map(toNode);
}
