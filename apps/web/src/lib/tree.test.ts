import type { TreeNode } from '@claude-tree/shared';
import { describe, expect, it } from 'vitest';
import { childrenOf, displaySummary, latestLeaf, type NodeMap, pathTo, siblingsOf } from './tree';

const node = (id: string, parentId: string | null, over: Partial<TreeNode> = {}): TreeNode => ({
  id,
  conversationId: 'c',
  parentId,
  role: 'user',
  content: id,
  summary: null,
  status: 'done',
  model: null,
  sources: null,
  createdAt: 0,
  ...over,
});

// テスト用のツリー
//   root ─ a1 ─┬─ u2（古い）
//              ├─ u3（新しい）─ a3
//              └─ opt（提案）
const nodes: NodeMap = Object.fromEntries(
  [
    node('root', null, { createdAt: 1 }),
    node('a1', 'root', { role: 'assistant', createdAt: 2 }),
    node('u2', 'a1', { createdAt: 3 }),
    node('u3', 'a1', { createdAt: 4 }),
    node('opt', 'a1', { role: 'option', createdAt: 5 }),
    node('a3', 'u3', { role: 'assistant', createdAt: 6 }),
  ].map((n) => [n.id, n]),
);

describe('tree: ツリー操作', () => {
  it('childrenOf: 子ノードを作成順に並べる', () => {
    const children = childrenOf(nodes);
    expect(children.get(null)?.map((n) => n.id)).toEqual(['root']);
    expect(children.get('a1')?.map((n) => n.id)).toEqual(['u2', 'u3', 'opt']);
  });

  it('pathTo: ルートから指定ノードまでの道のり', () => {
    expect(pathTo(nodes, 'a3').map((n) => n.id)).toEqual(['root', 'a1', 'u3', 'a3']);
    expect(pathTo(nodes, null)).toEqual([]);
    expect(pathTo(nodes, '存在しない')).toEqual([]);
  });

  it('latestLeaf: 一番新しい子をたどった末端（提案はたどらない）', () => {
    expect(latestLeaf(childrenOf(nodes), 'root')).toBe('a3');
    expect(latestLeaf(childrenOf(nodes), 'u2')).toBe('u2');
  });

  it('siblingsOf: 同じ親・同じ種類のノード（提案は含めない）', () => {
    const siblings = siblingsOf(childrenOf(nodes), nodes.u2);
    expect(siblings.map((n) => n.id)).toEqual(['u2', 'u3']);
  });

  it('displaySummary: 要約 → 生成中 → 本文の先頭30文字 の順で表示', () => {
    expect(displaySummary(node('x', null, { summary: '要約' }))).toBe('要約');
    expect(displaySummary(node('x', null, { status: 'streaming', content: '' }))).toBe('生成中…');
    expect(displaySummary(node('x', null, { content: 'あ'.repeat(31) }))).toBe(`${'あ'.repeat(30)}…`);
    expect(displaySummary(node('x', null, { content: '  ' }))).toBe('(空)');
  });
});
