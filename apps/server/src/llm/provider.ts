// LLM 呼び出しの抽象。将来 Anthropic API 版に差し替えられるようにする。

export interface GenerateRequest {
  system: string;
  prompt: string;
  model: string;
  /** テキストの増分が届くたびに呼ばれる */
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}

export interface LlmProvider {
  /** 生成完了後の全文を返す */
  generate(req: GenerateRequest): Promise<string>;
}
