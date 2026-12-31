import { describe, expect, it } from 'vitest';
import * as db from './db.ts';

// vitest.config.ts で CLAUDE_TREE_DB=:memory: を指定しているので、本物のデータには触れない

describe('db: 会話とノードの保存', () => {
  it('会話を作成・取得・名前変更・削除できる', () => {
    const conv = db.createConversation('テスト');
    expect(db.getConversation(conv.id)?.title).toBe('テスト');

    db.updateConversation(conv.id, { title: '変更後' });
    expect(db.getConversation(conv.id)?.title).toBe('変更後');

    db.deleteConversation(conv.id);
    expect(db.getConversation(conv.id)).toBeUndefined();
  });

  it('getPath: ルートから指定ノードまでを順に返す', () => {
    const conv = db.createConversation();
    const u1 = db.createNode({ conversationId: conv.id, parentId: null, role: 'user', content: 'q', status: 'done' });
    const a1 = db.createNode({
      conversationId: conv.id,
      parentId: u1.id,
      role: 'assistant',
      content: 'a',
      status: 'done',
    });
    const u2 = db.createNode({ conversationId: conv.id, parentId: a1.id, role: 'user', content: 'q2', status: 'done' });

    expect(db.getPath(u2.id).map((n) => n.id)).toEqual([u1.id, a1.id, u2.id]);
  });

  it('sources（統合元）を保存・復元できる', () => {
    const conv = db.createConversation();
    const n = db.createNode({
      conversationId: conv.id,
      parentId: null,
      role: 'user',
      content: '統合',
      status: 'done',
      sources: ['x', 'y'],
    });
    expect(db.getNode(n.id)?.sources).toEqual(['x', 'y']);
  });

  it('会話を消すと、その会話のノードも消える', () => {
    const conv = db.createConversation();
    const n = db.createNode({ conversationId: conv.id, parentId: null, role: 'user', content: 'q', status: 'done' });
    db.deleteConversation(conv.id);
    expect(db.getNode(n.id)).toBeUndefined();
  });

  it('updateNode: 指定した項目だけ変わる', () => {
    const conv = db.createConversation();
    const n = db.createNode({ conversationId: conv.id, parentId: null, role: 'option', content: 'q', status: 'done' });
    const updated = db.updateNode(n.id, { role: 'user' });
    expect(updated.role).toBe('user');
    expect(updated.content).toBe('q');
  });
});
