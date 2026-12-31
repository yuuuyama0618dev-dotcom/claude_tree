import { describe, expect, it } from 'vitest';
import { buildPrompt, splitMeta } from '../prompt.ts';
import { FakeProvider, lastUserMessage } from './fake.ts';

const node = (role: 'user' | 'assistant', content: string) => ({
  id: content,
  conversationId: 'c',
  parentId: null,
  role,
  content,
  summary: null,
  status: 'done' as const,
  model: null,
  sources: null,
  createdAt: 0,
});

describe('FakeProvider: 偽物の AI', () => {
  it('回答を少しずつ流し、流した合計と戻り値が一致する', async () => {
    const fake = new FakeProvider(() => 'abcdefghij', { chunkSize: 3 });
    const chunks: string[] = [];
    const full = await fake.generate({ system: '', prompt: '', model: 'sonnet', onDelta: (t) => chunks.push(t) });
    expect(chunks).toEqual(['abc', 'def', 'ghi', 'j']);
    expect(full).toBe('abcdefghij');
    expect(fake.calls).toHaveLength(1);
  });

  it('既定の回答は、本物と同じ形式のメタ情報を持つ', async () => {
    const fake = new FakeProvider();
    const prompt = buildPrompt([node('user', '選択肢を出して')]);
    const full = await fake.generate({ system: '', prompt, model: 'sonnet', onDelta: () => {} });
    const { body, meta } = splitMeta(full);
    expect(body).toContain('選択肢を出して');
    expect(meta.options).toHaveLength(2);
  });

  it('lastUserMessage: 最後のユーザー発言を取り出す', () => {
    const prompt = buildPrompt([node('user', '1つ目'), node('assistant', '回答'), node('user', '2つ目')]);
    expect(lastUserMessage(prompt)).toBe('2つ目');
  });
});
