import type { Conversation, ModelAlias, StreamEvent, TreeNode } from '@claude-tree/shared';
import { create } from 'zustand';
import { api, readStream } from './lib/api';
import { childrenOf, latestLeaf, type NodeMap } from './lib/tree';

interface State {
  conversations: Conversation[];
  currentId: string | null;
  nodes: NodeMap;
  selectedId: string | null;
  /** ストリーミング中の assistant ノードの途中テキスト */
  streaming: Record<string, string>;
  /** 生成エラー（assistantId → メッセージ） */
  errors: Record<string, string>;
  /** 統合の下準備の進捗（assistantId → メッセージ） */
  progress: Record<string, string>;
  /** 統合の対象として選んだ枝の先端ノード */
  mergeSelection: string[];
  collapsed: Record<string, boolean>;
  /** 未選択の提案を既定で隠すか */
  hideOptionsByDefault: boolean;
  /** 分岐点ごとの提案の表示/非表示（既定値の上書き） */
  optionsHidden: Record<string, boolean>;
  model: ModelAlias;
  busy: boolean;

  init(): Promise<void>;
  openConversation(id: string): Promise<void>;
  newConversation(): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  renameConversation(id: string, title: string): Promise<void>;
  select(id: string | null): void;
  /** 兄弟ノードへ切り替え、その先の最新の末端を選択する */
  selectBranch(id: string): void;
  toggleCollapse(id: string): void;
  /** 指定ノードの下にある未選択の提案を折りたたむ/展開する */
  toggleOptions(id: string): void;
  /** 全ての分岐点の提案をまとめて隠す/表示する */
  setHideOptionsByDefault(hide: boolean): void;
  setModel(model: ModelAlias): void;
  send(parentId: string | null, content: string): Promise<void>;
  regenerate(nodeId: string): Promise<void>;
  expand(optionId: string): Promise<void>;
  toggleMergeSelection(id: string): void;
  clearMergeSelection(): void;
  /** 選択中の枝を要約して統合する */
  merge(instruction: string): Promise<void>;
}

const MODEL_KEY = 'claude-tree:model';
const loadModel = (): ModelAlias => {
  try {
    return (localStorage.getItem(MODEL_KEY) as ModelAlias) || 'sonnet';
  } catch {
    return 'sonnet';
  }
};

const HIDE_OPTIONS_KEY = 'claude-tree:hide-options';
const loadHideOptions = (): boolean => {
  try {
    return localStorage.getItem(HIDE_OPTIONS_KEY) === '1';
  } catch {
    return false;
  }
};

/** 指定ノードの下の未選択の提案が隠れているか */
export const isOptionsHidden = (s: Pick<State, 'hideOptionsByDefault' | 'optionsHidden'>, id: string) =>
  s.optionsHidden[id] ?? s.hideOptionsByDefault;

export const useStore = create<State>((set, get) => {
  const putNodes = (list: TreeNode[]) =>
    set((s) => ({ nodes: { ...s.nodes, ...Object.fromEntries(list.map((n) => [n.id, n])) } }));

  const handleEvent = (conversationId: string) => (ev: StreamEvent) => {
    // 生成中に別の会話へ切り替えた場合、画面には反映しない（DB には保存済み）
    if (get().currentId !== conversationId) return;
    switch (ev.type) {
      case 'created':
        putNodes(ev.nodes);
        set((s) => ({ selectedId: ev.assistantId, streaming: { ...s.streaming, [ev.assistantId]: '' } }));
        break;
      case 'delta':
        set((s) => ({
          streaming: { ...s.streaming, [ev.assistantId]: (s.streaming[ev.assistantId] ?? '') + ev.text },
        }));
        break;
      case 'progress':
        set((s) => ({ progress: { ...s.progress, [ev.assistantId]: ev.message } }));
        break;
      case 'done': {
        putNodes(ev.nodes);
        const assistant = ev.nodes.find((n) => n.role === 'assistant');
        set((s) => {
          const streaming = { ...s.streaming };
          const progress = { ...s.progress };
          if (assistant) {
            delete streaming[assistant.id];
            delete progress[assistant.id];
          }
          return {
            streaming,
            progress,
            conversations: s.conversations.map((c) => (c.id === ev.conversation.id ? ev.conversation : c)),
          };
        });
        break;
      }
      case 'error':
        set((s) => {
          const node = s.nodes[ev.assistantId];
          const streaming = { ...s.streaming };
          delete streaming[ev.assistantId];
          const progress = { ...s.progress };
          delete progress[ev.assistantId];
          return {
            streaming,
            progress,
            errors: { ...s.errors, [ev.assistantId]: ev.message },
            nodes: node
              ? { ...s.nodes, [node.id]: { ...node, status: 'error', content: s.streaming[node.id] ?? '' } }
              : s.nodes,
          };
        });
        break;
    }
  };

  const runStream = async (request: () => Promise<Response>) => {
    const conversationId = get().currentId;
    if (!conversationId || get().busy) return;
    set({ busy: true });
    try {
      await readStream(await request(), handleEvent(conversationId));
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      set({ busy: false });
    }
  };

  return {
    conversations: [],
    currentId: null,
    nodes: {},
    selectedId: null,
    streaming: {},
    errors: {},
    progress: {},
    mergeSelection: [],
    collapsed: {},
    hideOptionsByDefault: loadHideOptions(),
    optionsHidden: {},
    model: loadModel(),
    busy: false,

    async init() {
      const conversations = await api.listConversations();
      set({ conversations });
      if (conversations[0]) await get().openConversation(conversations[0].id);
    },

    async openConversation(id) {
      const list = await api.listNodes(id);
      const nodes: NodeMap = Object.fromEntries(list.map((n) => [n.id, n]));
      const children = childrenOf(nodes);
      const roots = children.get(null) ?? [];
      const selectedId = roots.length ? latestLeaf(children, roots[roots.length - 1].id) : null;
      set({
        currentId: id,
        nodes,
        selectedId,
        streaming: {},
        errors: {},
        progress: {},
        mergeSelection: [],
        collapsed: {},
        optionsHidden: {},
      });
    },

    async newConversation() {
      const conv = await api.createConversation();
      set((s) => ({ conversations: [conv, ...s.conversations] }));
      await get().openConversation(conv.id);
    },

    async deleteConversation(id) {
      await api.deleteConversation(id);
      const conversations = get().conversations.filter((c) => c.id !== id);
      set({ conversations });
      if (get().currentId === id) {
        if (conversations[0]) await get().openConversation(conversations[0].id);
        else set({ currentId: null, nodes: {}, selectedId: null });
      }
    },

    async renameConversation(id, title) {
      const conv = await api.renameConversation(id, title);
      set((s) => ({ conversations: s.conversations.map((c) => (c.id === id ? conv : c)) }));
    },

    select: (id) => set({ selectedId: id }),

    selectBranch(id) {
      set({ selectedId: latestLeaf(childrenOf(get().nodes), id) });
    },

    toggleCollapse: (id) => set((s) => ({ collapsed: { ...s.collapsed, [id]: !s.collapsed[id] } })),

    toggleOptions: (id) => set((s) => ({ optionsHidden: { ...s.optionsHidden, [id]: !isOptionsHidden(s, id) } })),

    setHideOptionsByDefault(hide) {
      try {
        localStorage.setItem(HIDE_OPTIONS_KEY, hide ? '1' : '0');
      } catch {
        // 保存できなくても動作には影響しない
      }
      // 一括切替時は個別の上書きを捨てて、全分岐点を揃える
      set({ hideOptionsByDefault: hide, optionsHidden: {} });
    },

    setModel(model) {
      try {
        localStorage.setItem(MODEL_KEY, model);
      } catch {
        // 保存できなくても動作には影響しない
      }
      set({ model });
    },

    send: (parentId, content) => runStream(() => api.sendMessage(get().currentId!, parentId, content, get().model)),
    regenerate: (nodeId) => runStream(() => api.generate(nodeId, get().model)),
    expand: (optionId) => runStream(() => api.expand(optionId, get().model)),

    toggleMergeSelection(id) {
      const node = get().nodes[id];
      if (!node || node.role === 'option' || node.status !== 'done') return;
      set((s) => ({
        mergeSelection: s.mergeSelection.includes(id)
          ? s.mergeSelection.filter((x) => x !== id)
          : [...s.mergeSelection, id],
      }));
    },

    clearMergeSelection: () => set({ mergeSelection: [] }),

    async merge(instruction) {
      const nodeIds = get().mergeSelection;
      await runStream(async () => {
        const res = await api.merge(get().currentId!, nodeIds, instruction, get().model);
        if (res.ok) set({ mergeSelection: [] });
        return res;
      });
    },
  };
});
