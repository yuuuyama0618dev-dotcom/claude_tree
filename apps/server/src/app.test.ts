import type { Conversation, StreamEvent, TreeNode } from '@claude-tree/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from './app.ts';
import * as db from './db.ts';
import { FakeProvider } from './llm/fake.ts';
import { setProvider } from './llm/index.ts';
import { SUMMARIZE_SYSTEM_PROMPT } from './prompt.ts';

// サーバー全体のテスト。画面と同じように API を呼び、偽物の AI で回答を作らせる。
// DB はメモリ上の使い捨て（vitest.config.ts）なので、本物のデータには触れない。

let fake: FakeProvider;
beforeEach(() => {
  fake = new FakeProvider();
  setProvider(fake);
});

const post = (path: string, body: unknown) =>
  app.request(`/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** SSE（サーバーから少しずつ届くイベント）の本文を、イベントの配列にする */
async function readEvents(res: Response): Promise<StreamEvent[]> {
  const text = await res.text();
  return text
    .split('\n\n')
    .map((chunk) =>
      chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join(''),
    )
    .filter(Boolean)
    .map((data) => JSON.parse(data) as StreamEvent);
}

async function newConversation(): Promise<Conversation> {
  const res = await post('/conversations', {});
  expect(res.status).toBe(201);
  return res.json();
}

/** メッセージを送り、イベントと作られた assistant ノードを返す */
async function send(conversationId: string, content: string, parentId: string | null = null) {
  const res = await post(`/conversations/${conversationId}/messages`, { parentId, content, model: 'sonnet' });
  expect(res.status).toBe(200);
  const events = await readEvents(res);
  const created = events.find((e) => e.type === 'created');
  if (created?.type !== 'created') throw new Error('created イベントが届いていない');
  const assistant = db.getNode(created.assistantId) as TreeNode;
  return { events, assistant, user: db.getNode(assistant.parentId as string) as TreeNode };
}

describe('メッセージの送信', () => {
  it('created → delta（複数）→ done の順にイベントが届き、回答が保存される', async () => {
    const conv = await newConversation();
    const { events, assistant, user } = await send(conv.id, 'こんにちは');

    const types = events.map((e) => e.type);
    expect(types[0]).toBe('created');
    expect(types.at(-1)).toBe('done');
    expect(types.filter((t) => t === 'delta').length).toBeGreaterThan(1);

    expect(assistant.status).toBe('done');
    expect(assistant.content).toBe('（偽物の AI）「こんにちは」を受け取りました。');
    expect(assistant.summary).toBe('「こんにちは」への回答');
    expect(user.summary).toBe('こんにちは');
  });

  it('メタ情報（<meta>…）は画面に流れない', async () => {
    const conv = await newConversation();
    const { events } = await send(conv.id, 'テスト');
    const streamed = events.map((e) => (e.type === 'delta' ? e.text : '')).join('');
    expect(streamed).toBe('（偽物の AI）「テスト」を受け取りました。\n');
    expect(streamed).not.toContain('<meta');
  });

  it('最初のやり取りで、会話のタイトルが付く', async () => {
    const conv = await newConversation();
    await send(conv.id, '旅行の計画');
    expect(db.getConversation(conv.id)?.title).toBe('旅行の計画');
  });

  it('AI が選択肢を示したら、提案ノードが作られる', async () => {
    const conv = await newConversation();
    const { assistant } = await send(conv.id, '選択肢を出して');
    const options = db.listNodes(conv.id).filter((n) => n.role === 'option');
    expect(options.map((n) => n.content)).toEqual(['案Aについて詳しく教えて', '案Bについて詳しく教えて']);
    expect(options.every((n) => n.parentId === assistant.id)).toBe(true);
  });

  it('途中のノードから送ると、分岐になり、AI にはその枝の履歴だけが渡る', async () => {
    const conv = await newConversation();
    const first = await send(conv.id, '質問1');
    await send(conv.id, '枝A', first.assistant.id);
    await send(conv.id, '枝B', first.assistant.id);

    const children = db.listNodes(conv.id).filter((n) => n.parentId === first.assistant.id);
    expect(children.map((n) => n.content)).toEqual(['枝A', '枝B']);

    const lastPrompt = fake.calls.at(-1)?.prompt ?? '';
    expect(lastPrompt).toContain('枝B');
    expect(lastPrompt).not.toContain('枝A');
  });

  it('AI が失敗したら error イベントが届き、途中までの回答は残る', async () => {
    setProvider({
      async generate(req) {
        req.onDelta('途中まで');
        throw new Error('CLI が落ちた');
      },
    });
    const conv = await newConversation();
    const { events, assistant } = await send(conv.id, '質問');
    expect(events.at(-1)).toMatchObject({ type: 'error', message: 'CLI が落ちた' });
    expect(assistant.status).toBe('error');
    expect(assistant.content).toBe('途中まで');
  });

  it('入力の誤りは 400 / 404 で断る', async () => {
    const conv = await newConversation();
    expect((await post(`/conversations/${conv.id}/messages`, { parentId: null, content: '  ' })).status).toBe(400);
    expect((await post(`/conversations/${conv.id}/messages`, { parentId: 'x', content: 'a' })).status).toBe(400);
    expect((await post('/conversations/存在しない/messages', { parentId: null, content: 'a' })).status).toBe(404);
  });
});

describe('再生成と提案の展開', () => {
  it('回答を再生成すると、同じ質問の下に兄弟の回答が増える', async () => {
    const conv = await newConversation();
    const { assistant, user } = await send(conv.id, '質問');
    await readEvents(await post(`/nodes/${assistant.id}/generate`, { model: 'sonnet' }));
    const answers = db.listNodes(conv.id).filter((n) => n.parentId === user.id);
    expect(answers).toHaveLength(2);
  });

  it('提案ノードを展開すると、ユーザーの発言に変わり、回答が付く', async () => {
    const conv = await newConversation();
    await send(conv.id, '選択肢を出して');
    const option = db.listNodes(conv.id).find((n) => n.role === 'option') as TreeNode;

    await readEvents(await post(`/nodes/${option.id}/expand`, { model: 'sonnet' }));
    expect(db.getNode(option.id)?.role).toBe('user');
    const reply = db.listNodes(conv.id).find((n) => n.parentId === option.id);
    expect(reply?.status).toBe('done');
  });

  it('提案ノード以外は展開できない', async () => {
    const conv = await newConversation();
    const { user } = await send(conv.id, '質問');
    expect((await post(`/nodes/${user.id}/expand`, { model: 'sonnet' })).status).toBe(400);
  });
});

describe('枝の統合', () => {
  it('各枝を要約してから統合し、統合リクエストは共通の祖先の下に作られる', async () => {
    const conv = await newConversation();
    const root = await send(conv.id, '前提');
    const a = await send(conv.id, '枝A', root.assistant.id);
    const b = await send(conv.id, '枝B', root.assistant.id);
    fake.calls.length = 0;

    const res = await post(`/conversations/${conv.id}/merge`, { nodeIds: [a.assistant.id, b.assistant.id] });
    const events = await readEvents(res);

    // 要約は「共通部分 + 枝2本」の3回、最後に統合で1回
    const summarizeCalls = fake.calls.filter((c) => c.system === SUMMARIZE_SYSTEM_PROMPT);
    expect(summarizeCalls).toHaveLength(3);
    expect(fake.calls).toHaveLength(4);
    expect(events.some((e) => e.type === 'progress')).toBe(true);
    expect(events.at(-1)?.type).toBe('done');

    const request = db.listNodes(conv.id).find((n) => n.sources) as TreeNode;
    expect(request.parentId).toBe(root.assistant.id);
    expect(request.sources).toEqual([a.assistant.id, b.assistant.id]);
  });

  it('同じ枝のノードだけでは統合できない', async () => {
    const conv = await newConversation();
    const first = await send(conv.id, '質問');
    const res = await post(`/conversations/${conv.id}/merge`, { nodeIds: [first.user.id, first.assistant.id] });
    expect(res.status).toBe(400);
  });
});
