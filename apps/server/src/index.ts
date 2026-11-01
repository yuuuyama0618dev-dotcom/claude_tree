import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { GenerateBody, MergeBody, ModelAlias, SendMessageBody, StreamEvent, TreeNode } from '@claude-tree/shared';
import * as db from './db.ts';
import { generateReply, resolveMergeTargets } from './generate.ts';
import { DEFAULT_MERGE_INSTRUCTION } from './prompt.ts';

const MODELS: ModelAlias[] = ['sonnet', 'opus', 'haiku'];
const PORT = Number(process.env.PORT ?? 8787);

const app = new Hono().basePath('/api');

app.onError((err, c) => c.json({ error: err.message }, 500));

app.get('/conversations', (c) => c.json(db.listConversations()));

app.post('/conversations', (c) => c.json(db.createConversation(), 201));

app.patch('/conversations/:id', async (c) => {
  const { title } = await c.req.json<{ title?: string }>();
  const conv = db.updateConversation(c.req.param('id'), { title });
  return conv ? c.json(conv) : c.json({ error: 'not found' }, 404);
});

app.delete('/conversations/:id', (c) => {
  db.deleteConversation(c.req.param('id'));
  return c.body(null, 204);
});

app.get('/conversations/:id/nodes', (c) => c.json(db.listNodes(c.req.param('id'))));

/** 生成処理を SSE として返す。生成本体はクライアントが切断しても最後まで走らせる */
function sseGenerate(
  c: Context,
  run: (emit: (ev: StreamEvent) => void) => Promise<void>,
) {
  return streamSSE(c, async (stream) => {
    let open = true;
    stream.onAbort(() => {
      open = false;
    });
    // 書き込みは順番に連結し、ストリームを閉じる前に全て書き終える
    let writes = Promise.resolve();
    await run((ev) => {
      writes = writes.then(() => (open ? stream.writeSSE({ data: JSON.stringify(ev) }) : undefined));
    });
    await writes;
  });
}

const pickModel = (m: unknown): ModelAlias => (MODELS.includes(m as ModelAlias) ? (m as ModelAlias) : 'sonnet');

// 新しいユーザー発言を投稿して返答を生成（任意ノードからの分岐・編集もこれで行う）
app.post('/conversations/:id/messages', async (c) => {
  const conversationId = c.req.param('id');
  if (!db.getConversation(conversationId)) return c.json({ error: 'not found' }, 404);
  const body = await c.req.json<SendMessageBody>();
  if (!body.content?.trim()) return c.json({ error: 'content is required' }, 400);
  if (body.parentId && db.getNode(body.parentId)?.conversationId !== conversationId) {
    return c.json({ error: 'invalid parentId' }, 400);
  }

  const user = db.createNode({
    conversationId,
    parentId: body.parentId,
    role: 'user',
    content: body.content.trim(),
    status: 'done',
  });
  return sseGenerate(c, (emit) => generateReply(user, pickModel(body.model), emit, [user]));
});

// 複数の枝を要約して1つのドキュメントに統合する。
// 共通の祖先の下に「統合リクエスト」（user）を作り、その返答として統合結果を生成する
app.post('/conversations/:id/merge', async (c) => {
  const conversationId = c.req.param('id');
  if (!db.getConversation(conversationId)) return c.json({ error: 'not found' }, 404);
  const body = await c.req.json<MergeBody>();

  let targets: ReturnType<typeof resolveMergeTargets>;
  try {
    targets = resolveMergeTargets(conversationId, body.nodeIds ?? []);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  const lca = targets.commonPath[targets.commonPath.length - 1];
  const user = db.createNode({
    conversationId,
    parentId: lca?.id ?? null,
    role: 'user',
    content: body.instruction?.trim() || DEFAULT_MERGE_INSTRUCTION,
    summary: `${targets.tipIds.length}つの枝を統合`,
    status: 'done',
    sources: targets.tipIds,
  });
  return sseGenerate(c, (emit) => generateReply(user, pickModel(body.model), emit, [user]));
});

// assistant ノードの再生成（兄弟ノードとして追加）、または user ノードへの返答生成
app.post('/nodes/:id/generate', async (c) => {
  const node = db.getNode(c.req.param('id'));
  if (!node) return c.json({ error: 'not found' }, 404);
  const { model } = await c.req.json<GenerateBody>();

  let user: TreeNode | undefined;
  if (node.role === 'user') user = node;
  else if (node.role === 'assistant' && node.parentId) user = db.getNode(node.parentId);
  if (!user) return c.json({ error: 'cannot generate from this node' }, 400);
  return sseGenerate(c, (emit) => generateReply(user, pickModel(model), emit));
});

// AI 提案（option ノード）を選んで展開する：option を user 発言に昇格させて返答を生成
app.post('/nodes/:id/expand', async (c) => {
  const node = db.getNode(c.req.param('id'));
  if (!node || node.role !== 'option') return c.json({ error: 'not an option node' }, 400);
  const { model } = await c.req.json<GenerateBody>();

  const user = db.updateNode(node.id, { role: 'user' });
  return sseGenerate(c, (emit) => generateReply(user, pickModel(model), emit, [user]));
});

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, (info) => {
  console.log(`claude-tree server: http://127.0.0.1:${info.port}/api`);
});
