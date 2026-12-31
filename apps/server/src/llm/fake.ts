import { setTimeout as sleep } from 'node:timers/promises';
import type { GenerateRequest, LlmProvider } from './provider.ts';

// 偽物の AI。本物の Claude の代わりに、決まった答えを返す。
// - テストで使う（利用枠を消費せず、毎回同じ結果になる）
// - `LLM_PROVIDER=fake pnpm dev` で起動すれば、画面の動作確認にも使える

/** 応答の決め方。文字列を返すと回答、Error を投げると失敗を再現できる */
export type FakeResponder = (req: GenerateRequest) => string | Promise<string>;

export interface FakeOptions {
  /** 回答を何文字ずつ流すか（ストリーミングの再現） */
  chunkSize?: number;
  /** 1回流すごとに待つミリ秒（画面確認用。テストでは 0） */
  delayMs?: number;
}

export class FakeProvider implements LlmProvider {
  /** これまでに受けた依頼。テストで「何を頼まれたか」を確かめるのに使う */
  readonly calls: GenerateRequest[] = [];

  private readonly respond: FakeResponder;
  private readonly options: FakeOptions;

  constructor(respond: FakeResponder = defaultResponder, options: FakeOptions = {}) {
    this.respond = respond;
    this.options = options;
  }

  async generate(req: GenerateRequest): Promise<string> {
    this.calls.push(req);
    const full = await this.respond(req);
    const size = this.options.chunkSize ?? 5;
    for (let i = 0; i < full.length; i += size) {
      if (req.signal?.aborted) throw new Error('aborted');
      if (this.options.delayMs) await sleep(this.options.delayMs);
      req.onDelta(full.slice(i, i + size));
    }
    return full;
  }
}

/** プロンプト中の最後の <user> の発言を取り出す */
export function lastUserMessage(prompt: string): string {
  const matches = [...prompt.matchAll(/<user>\n([\s\S]*?)\n<\/user>/g)];
  return matches.at(-1)?.[1] ?? '';
}

/**
 * 既定の応答。
 * - 普通の会話：受け取った発言をそのまま返す（メタ情報付き）
 * - 発言に「選択肢」が含まれる：分岐の提案を2つ付ける
 * - 要約の依頼（統合の下準備）：短い要約を返す
 */
export const defaultResponder: FakeResponder = (req) => {
  const user = lastUserMessage(req.prompt);
  if (!user) {
    // 統合や要約など、<user> を含まないプロンプト
    return `（偽物の AI）要約・統合の結果です。\n<meta>{"user_summary": "", "summary": "統合結果", "options": []}</meta>`;
  }
  const short = user.replace(/\s+/g, ' ').slice(0, 20);
  const options = user.includes('選択肢') ? ['案Aについて詳しく教えて', '案Bについて詳しく教えて'] : [];
  const meta = { user_summary: short, summary: `「${short}」への回答`, options };
  return `（偽物の AI）「${user}」を受け取りました。\n<meta>${JSON.stringify(meta)}</meta>`;
};
