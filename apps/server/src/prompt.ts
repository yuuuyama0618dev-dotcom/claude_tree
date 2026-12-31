import type { TreeNode } from '@claude-tree/shared';

const META_OPEN = '<meta>';
const META_CLOSE = '</meta>';

export const SYSTEM_PROMPT = `あなたは親切で有能なアシスタントです。ユーザーと同じ言語で、Markdown を使って分かりやすく回答してください。

この会話はツリー構造で管理されています。与えられる履歴は、ルートから現在の枝までの発言だけです。

回答本文のあとに、必ず次の形式のメタ情報を1つだけ付けてください（ユーザーには表示されません）。
${META_OPEN}{"user_summary": "...", "summary": "...", "options": ["...", "..."]}${META_CLOSE}

- user_summary: 直前のユーザー発言の要約（25文字以内の名詞句）
- summary: あなたの今回の回答の要約（25文字以内の名詞句）
- options: 回答の中で、話題や選択肢が明確に複数に分かれる場合だけ、ユーザーが次に選べる方向性を2〜4個。
  それぞれ「〜について詳しく」のような、ユーザーの次の依頼文として15〜40文字で書く。分岐が無ければ空配列 []。`;

const serializeTurns = (path: TreeNode[]) =>
  path
    .filter((n) => n.role !== 'option' && n.status !== 'streaming' && n.content.trim() !== '')
    .map((n) => `<${n.role}>\n${n.content}\n</${n.role}>`)
    .join('\n\n');

/** ルート→対象ノードのパスを、CLI に渡す1つのプロンプトに直列化する */
export function buildPrompt(path: TreeNode[]): string {
  const turns = serializeTurns(path);
  return `以下はこれまでの会話です。最後の <user> の発言に、アシスタントとして返答してください。
返答には <assistant> タグを付けず、本文とメタ情報だけを出力してください。

<conversation>
${turns}
</conversation>`;
}

export interface Meta {
  userSummary: string | null;
  summary: string | null;
  options: string[];
}

/** 応答全文から本文とメタ情報を分離する */
export function splitMeta(full: string): { body: string; meta: Meta } {
  const start = full.lastIndexOf(META_OPEN);
  const fallback: Meta = { userSummary: null, summary: null, options: [] };
  if (start < 0) return { body: full.trim(), meta: fallback };

  const body = full.slice(0, start).trim();
  const end = full.indexOf(META_CLOSE, start);
  const json = full.slice(start + META_OPEN.length, end < 0 ? undefined : end);
  try {
    const raw = JSON.parse(json);
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
      body,
      meta: {
        userSummary: str(raw.user_summary),
        summary: str(raw.summary),
        options: Array.isArray(raw.options)
          ? raw.options.filter((o: unknown): o is string => typeof o === 'string' && o.trim() !== '').slice(0, 4)
          : [],
      },
    };
  } catch {
    return { body, meta: fallback };
  }
}

/**
 * ストリーミング中、<meta> 以降を画面に流さないためのフィルタ。
 * push した累積テキストのうち、表示してよい新しい部分だけを返す。
 */
export function createMetaFilter() {
  let full = '';
  let emitted = 0;
  return (chunk: string): string => {
    full += chunk;
    let visibleEnd = full.indexOf(META_OPEN);
    if (visibleEnd < 0) {
      // 末尾が "<me" のように <meta> の途中かもしれない部分は保留する
      visibleEnd = full.length;
      for (let k = Math.min(META_OPEN.length - 1, full.length); k > 0; k--) {
        if (META_OPEN.startsWith(full.slice(-k))) {
          visibleEnd = full.length - k;
          break;
        }
      }
    }
    if (visibleEnd <= emitted) return '';
    const out = full.slice(emitted, visibleEnd);
    emitted = visibleEnd;
    return out;
  };
}

/** メタ情報が得られなかった時の概要 */
export function fallbackSummary(text: string): string {
  const firstLine =
    text
      .replace(/[#>*`_-]/g, '')
      .trim()
      .split('\n')
      .find((l) => l.trim()) ?? '';
  return firstLine.length > 25 ? `${firstLine.slice(0, 25)}…` : firstLine;
}

// ---- 統合（要約方式） ----

export const SUMMARIZE_SYSTEM_PROMPT = `あなたは会話の要約係です。与えられた会話の一部を、後で他の会話と1つにまとめるための材料として要約します。
挨拶や前置きは書かず、要約本文だけを Markdown で出力してください。`;

/** 会話の一区間を、統合の材料として要約させるプロンプト */
export function buildSummarizePrompt(segment: TreeNode[], role: 'common' | 'branch'): string {
  const focus = role === 'common' ? 'これは複数の枝に共通する前提部分の会話です。' : 'これは会話の一つの枝です。';
  return `${focus}この会話の要点を要約してください。
具体的な情報（数値・名称・理由など）は省略せず、結論が出ていない点があればそれも残してください。

<conversation>
${serializeTurns(segment)}
</conversation>`;
}

export const DEFAULT_MERGE_INSTRUCTION = '各枝の内容を1つにまとめてください。';

/** 共通部分と各枝の要約から、統合ドキュメントを作らせるプロンプト */
export function buildMergePrompt(input: {
  common: string | null;
  branches: { title: string; summary: string }[];
  instruction: string;
}): string {
  const common = input.common ? `<common_context>\n${input.common}\n</common_context>\n\n` : '';
  const branches = input.branches
    .map((b, i) => `<branch index="${i + 1}" title="${b.title.replace(/"/g, "'")}">\n${b.summary}\n</branch>`)
    .join('\n\n');
  return `ツリー状に分岐した会話を統合します。以下は共通の前提と、各枝の会話の要約です。

${common}${branches}

指示: ${input.instruction}

形式は指示に従ってください。指示に特に無ければ次の点だけ守ってください。
- 全ての枝の要点を反映する
- 枝の間で食い違う内容があれば、そのことが分かるように書く
- 本文に <assistant> タグは付けない`;
}
