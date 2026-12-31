import type { TreeNode } from '@claude-tree/shared';
import { describe, expect, it } from 'vitest';
import { pathToMarkdown, toFileName } from './markdown';

const node = (over: Partial<TreeNode>): TreeNode => ({
  id: 'id',
  conversationId: 'c',
  parentId: null,
  role: 'user',
  content: '',
  summary: null,
  status: 'done',
  model: null,
  sources: null,
  createdAt: 0,
  ...over,
});

describe('toFileName: ファイル名に使えない文字を除く', () => {
  it('記号を _ に置き換えて .md を付ける', () => {
    expect(toFileName('a/b:c?')).toBe('a_b_c_.md');
  });
  it('空なら既定の名前にする', () => {
    expect(toFileName('  ')).toBe('claude-tree.md');
  });
});

describe('pathToMarkdown: 会話を Markdown にする', () => {
  it('発言者ごとに見出しを付け、本文の見出しを2段下げる（コードブロック内は変えない）', () => {
    const md = pathToMarkdown(
      'タイトル',
      [
        node({ role: 'user', content: '質問' }),
        node({ role: 'option', content: '提案は出力しない' }),
        node({ role: 'assistant', model: 'sonnet', content: '# 見出し\n```\n# コメント\n```' }),
      ],
      {},
    );
    expect(md).toContain('# タイトル');
    expect(md).toContain('## あなた\n\n質問');
    expect(md).toContain('## Claude（sonnet）\n\n### 見出し\n```\n# コメント\n```');
    expect(md).not.toContain('提案は出力しない');
  });
});
