import type { TreeNode } from '@claude-tree/shared';
import { describe, expect, it } from 'vitest';
import { buildMergePrompt, buildPrompt, createMetaFilter, fallbackSummary, splitMeta } from './prompt.ts';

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

describe('splitMeta: 回答の本文とメタ情報を分ける', () => {
  it('正しい形式なら、本文・要約・提案を取り出す', () => {
    const full =
      '本文です。\n<meta>{"user_summary": "質問", "summary": "回答", "options": ["Aについて", "Bについて"]}</meta>';
    expect(splitMeta(full)).toEqual({
      body: '本文です。',
      meta: { userSummary: '質問', summary: '回答', options: ['Aについて', 'Bについて'] },
    });
  });

  it('メタ情報が無ければ、全文を本文として扱う', () => {
    expect(splitMeta('  本文だけ  ')).toEqual({
      body: '本文だけ',
      meta: { userSummary: null, summary: null, options: [] },
    });
  });

  it('JSON が壊れていても、本文は失わない', () => {
    const { body, meta } = splitMeta('本文<meta>{壊れたJSON</meta>');
    expect(body).toBe('本文');
    expect(meta).toEqual({ userSummary: null, summary: null, options: [] });
  });

  it('閉じタグが無くても解析できる（出力が途中で切れた場合）', () => {
    expect(splitMeta('本文<meta>{"summary": "要約"}').meta.summary).toBe('要約');
  });

  it('本文中に <meta> が出てきても、最後のものをメタ情報とみなす', () => {
    const { body, meta } = splitMeta('`<meta>` の説明\n<meta>{"summary": "要約"}</meta>');
    expect(body).toBe('`<meta>` の説明');
    expect(meta.summary).toBe('要約');
  });

  it('提案は最大4つ、空文字や文字列以外は除く', () => {
    const full = '<meta>{"options": ["1", "", 3, "2", "3", "4", "5"]}</meta>';
    expect(splitMeta(full).meta.options).toEqual(['1', '2', '3', '4']);
  });
});

describe('createMetaFilter: ストリーミング中に <meta> 以降を画面に出さない', () => {
  it('<meta> より前だけを流す', () => {
    const push = createMetaFilter();
    expect(push('こんにちは')).toBe('こんにちは');
    expect(push('。<meta>{"summary"')).toBe('。');
    expect(push(': "x"}</meta>')).toBe('');
  });

  it('<meta> がチャンクの境目で分かれても漏らさない', () => {
    const push = createMetaFilter();
    expect(push('本文<me')).toBe('本文');
    expect(push('ta>{}')).toBe('');
  });

  it('"<me" で始まる普通の文字列なら、続きが来た時点で流す', () => {
    const push = createMetaFilter();
    expect(push('a<me')).toBe('a');
    expect(push('mo')).toBe('<memo');
  });
});

describe('buildPrompt: 会話の履歴を1つのプロンプトにする', () => {
  it('提案ノード・生成中・空のノードは含めない', () => {
    const prompt = buildPrompt([
      node({ role: 'user', content: '質問1' }),
      node({ role: 'assistant', content: '回答1' }),
      node({ role: 'option', content: '提案' }),
      node({ role: 'assistant', content: '生成中の回答', status: 'streaming' }),
      node({ role: 'user', content: '   ' }),
      node({ role: 'user', content: '質問2' }),
    ]);
    expect(prompt).toContain('<user>\n質問1\n</user>\n\n<assistant>\n回答1\n</assistant>\n\n<user>\n質問2\n</user>');
    expect(prompt).not.toContain('提案');
    expect(prompt).not.toContain('生成中の回答');
  });
});

describe('buildMergePrompt: 統合用のプロンプト', () => {
  it('枝のタイトルに含まれる " を \' に置き換える（属性が壊れないように）', () => {
    const prompt = buildMergePrompt({
      common: null,
      branches: [{ title: 'A"B', summary: '要約' }],
      instruction: 'まとめて',
    });
    expect(prompt).toContain(`<branch index="1" title="A'B">`);
    expect(prompt).not.toContain('<common_context>');
  });
});

describe('fallbackSummary: メタ情報が無いときの概要', () => {
  it('最初の行から Markdown 記号を除き、25文字で切る', () => {
    expect(fallbackSummary('# 見出し\n本文')).toBe('見出し');
    expect(fallbackSummary('あ'.repeat(30))).toBe(`${'あ'.repeat(25)}…`);
  });
});
