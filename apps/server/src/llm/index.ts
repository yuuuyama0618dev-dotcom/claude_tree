import { ClaudeCliProvider } from './claudeCli.ts';
import { FakeProvider } from './fake.ts';
import type { LlmProvider } from './provider.ts';

// どの AI を使うかを決める場所。
// 環境変数 LLM_PROVIDER=fake か、起動オプション --fake-llm（pnpm dev:fake）なら偽物の AI、
// それ以外は本物（Claude Code CLI）を使う。

function createDefaultProvider(): LlmProvider {
  if (process.env.LLM_PROVIDER === 'fake' || process.argv.includes('--fake-llm')) {
    const delayMs = Number(process.env.FAKE_DELAY_MS ?? 30);
    return new FakeProvider(undefined, { delayMs });
  }
  return new ClaudeCliProvider();
}

let current: LlmProvider | undefined;

/** 今使う AI を返す */
export function getProvider(): LlmProvider {
  current ??= createDefaultProvider();
  return current;
}

/** 使う AI を差し替える（テスト用） */
export function setProvider(provider: LlmProvider): void {
  current = provider;
}
