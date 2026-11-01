// サーバーとフロントで共有する型定義（型のみ。ランタイムコードは置かない）

export type Role = 'user' | 'assistant' | 'option';

export type NodeStatus = 'done' | 'streaming' | 'error';

export interface TreeNode {
  id: string;
  conversationId: string;
  parentId: string | null;
  role: Role;
  content: string;
  /** ツリー表示用の短い概要 */
  summary: string | null;
  status: NodeStatus;
  model: string | null;
  /** 統合リクエスト（user ノード）の場合、材料にした枝の先端ノード ID */
  sources: string[] | null;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export type ModelAlias = 'sonnet' | 'opus' | 'haiku';

export interface SendMessageBody {
  /** null の場合は会話のルートとして投稿する */
  parentId: string | null;
  content: string;
  model: ModelAlias;
}

export interface GenerateBody {
  model: ModelAlias;
}

export interface MergeBody {
  /** 統合する枝の先端ノード */
  nodeIds: string[];
  /** 統合のしかたの指示（省略時は各枝の内容を1つにまとめる） */
  instruction?: string;
  model: ModelAlias;
}

/** 生成系エンドポイントが SSE で返すイベント */
export type StreamEvent =
  | { type: 'created'; nodes: TreeNode[]; assistantId: string }
  | { type: 'delta'; assistantId: string; text: string }
  /** 統合の下準備（枝の要約など）の進捗 */
  | { type: 'progress'; assistantId: string; message: string }
  | { type: 'done'; nodes: TreeNode[]; conversation: Conversation }
  | { type: 'error'; assistantId: string; message: string };
