import type { TreeNode } from '@claude-tree/shared';
import dagre from '@dagrejs/dagre';
import {
  Background,
  Controls,
  type Edge,
  Handle,
  MiniMap,
  type Node,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { childrenOf, displaySummary, pathTo } from '../lib/tree';
import { isOptionsHidden, useStore } from '../store';

const NODE_W = 220;
const NODE_H = 64;

type ChatNodeData = {
  node: TreeNode;
  onPath: boolean;
  selected: boolean;
  childCount: number;
  collapsed: boolean;
  /** このノードの下にある未選択の提案の数 */
  optionCount: number;
  optionsHidden: boolean;
  /** 統合の対象として選ばれているか */
  mergeSelected: boolean;
};
type ChatFlowNode = Node<ChatNodeData, 'chat'>;

const ROLE_LABEL = { user: 'あなた', assistant: 'Claude', option: '提案' } as const;

/** 折りたたみ操作の前に呼び、レイアウトが変わっても指定ノードを画面上の同じ位置に保つ */
const KeepInPlaceContext = createContext<(id: string) => void>(() => {});

const ChatNodeView = memo(({ data }: NodeProps<ChatFlowNode>) => {
  const { node, onPath, selected, childCount, collapsed, optionCount, optionsHidden, mergeSelected } = data;
  const toggleCollapse = useStore((s) => s.toggleCollapse);
  const toggleOptions = useStore((s) => s.toggleOptions);
  const keepInPlace = useContext(KeepInPlaceContext);
  const cls = [
    'tree-node',
    `role-${node.role}`,
    `status-${node.status}`,
    node.sources && 'is-merge',
    onPath && 'on-path',
    selected && 'selected',
    mergeSelected && 'merge-selected',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} title={node.content}>
      <Handle type="target" position={Position.Top} />
      <div className="tree-node-role">
        {node.sources ? '統合' : ROLE_LABEL[node.role]}
        {mergeSelected && <span className="merge-badge">統合対象</span>}
      </div>
      <div className="tree-node-summary">{displaySummary(node)}</div>
      {childCount > 0 && (
        <button
          className="tree-node-toggle nodrag"
          onClick={(e) => {
            e.stopPropagation();
            keepInPlace(node.id);
            toggleCollapse(node.id);
          }}
          title={collapsed ? '子孫を展開' : '子孫を折りたたむ'}
        >
          {collapsed ? `+${childCount}` : '−'}
        </button>
      )}
      {optionCount > 0 && !collapsed && (
        <button
          className={`tree-node-options nodrag ${optionsHidden ? 'is-hidden' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            keepInPlace(node.id);
            toggleOptions(node.id);
          }}
          title={optionsHidden ? '未選択の提案を表示' : '未選択の提案を隠す'}
        >
          {optionsHidden ? `提案 +${optionCount}` : '提案を隠す'}
        </button>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
});

const nodeTypes = { chat: ChatNodeView };

type HideState = { hideOptionsByDefault: boolean; optionsHidden: Record<string, boolean> };

function layout(
  nodes: Record<string, TreeNode>,
  selectedId: string | null,
  collapsed: Record<string, boolean>,
  hide: HideState,
  mergeSelection: string[],
) {
  const children = childrenOf(nodes);
  const onPath = new Set(pathTo(nodes, selectedId).map((n) => n.id));

  // 折りたたまれたノードの子孫と、隠した提案（選択中のものは除く）は表示しない
  const visible: TreeNode[] = [];
  const walk = (parentId: string | null) => {
    const hideOptions = parentId !== null && isOptionsHidden(hide, parentId);
    for (const n of children.get(parentId) ?? []) {
      if (n.role === 'option' && hideOptions && n.id !== selectedId) continue;
      visible.push(n);
      if (!collapsed[n.id]) walk(n.id);
    }
  };
  walk(null);

  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 24, ranksep: 48 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of visible) g.setNode(n.id, { width: NODE_W, height: NODE_H });
  for (const n of visible) if (n.parentId) g.setEdge(n.parentId, n.id);
  dagre.layout(g);

  const flowNodes: ChatFlowNode[] = visible.map((n) => {
    const p = g.node(n.id);
    const kids = children.get(n.id) ?? [];
    return {
      id: n.id,
      type: 'chat',
      position: { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 },
      width: NODE_W,
      height: NODE_H,
      data: {
        node: n,
        onPath: onPath.has(n.id),
        selected: n.id === selectedId,
        childCount: kids.length,
        collapsed: !!collapsed[n.id],
        optionCount: kids.filter((k) => k.role === 'option').length,
        optionsHidden: isOptionsHidden(hide, n.id),
        mergeSelected: mergeSelection.includes(n.id),
      },
      draggable: false,
    };
  });
  const flowEdges: Edge[] = visible
    .filter((n) => n.parentId)
    .map((n) => ({
      id: `${n.parentId}-${n.id}`,
      source: n.parentId!,
      target: n.id,
      type: 'smoothstep',
      className: onPath.has(n.id) ? 'edge-on-path' : n.role === 'option' ? 'edge-option' : undefined,
    }));
  // 統合元の枝 → 統合リクエストへの参照線（レイアウトには影響させない）
  const visibleIds = new Set(visible.map((n) => n.id));
  for (const n of visible) {
    for (const src of n.sources ?? []) {
      if (!visibleIds.has(src)) continue;
      flowEdges.push({
        id: `ref-${src}-${n.id}`,
        source: src,
        target: n.id,
        className: 'edge-merge',
        selectable: false,
      });
    }
  }
  return { flowNodes, flowEdges };
}

function minimapClass(n: Node): string {
  const { node, optionCount, optionsHidden, collapsed, onPath } = n.data as ChatNodeData;
  return [
    `minimap-${node.role}`,
    node.sources && 'minimap-merge',
    onPath && 'minimap-on-path',
    ((optionCount > 0 && optionsHidden) || collapsed) && 'minimap-folded',
  ]
    .filter(Boolean)
    .join(' ');
}

function OptionsPanel() {
  const hideByDefault = useStore((s) => s.hideOptionsByDefault);
  const optionsHidden = useStore((s) => s.optionsHidden);
  const nodes = useStore((s) => s.nodes);
  const setHide = useStore((s) => s.setHideOptionsByDefault);
  const keepInPlace = useContext(KeepInPlaceContext);

  // 個別操作で混在している場合も含め、今見えている状態を基準に切り替える
  const parents = useMemo(() => {
    const set = new Set<string>();
    for (const n of Object.values(nodes)) if (n.role === 'option' && n.parentId) set.add(n.parentId);
    return [...set];
  }, [nodes]);
  if (parents.length === 0) return null;
  const hiddenCount = parents.filter((id) =>
    isOptionsHidden({ hideOptionsByDefault: hideByDefault, optionsHidden }, id),
  ).length;
  const allHidden = hiddenCount === parents.length;

  return (
    <Panel position="top-left" className="tree-panel">
      <button
        onClick={() => {
          const selectedId = useStore.getState().selectedId;
          if (selectedId) keepInPlace(selectedId);
          setHide(!allHidden);
        }}
        title="ユーザーが会話を続けていない提案ノードを、まとめて折りたたむ/展開する"
      >
        {allHidden ? '未選択の提案を表示' : '未選択の提案をすべて隠す'}
      </button>
    </Panel>
  );
}

function MergePanel() {
  const selection = useStore((s) => s.mergeSelection);
  const busy = useStore((s) => s.busy);
  const { clearMergeSelection, merge } = useStore.getState();
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState('');

  if (selection.length === 0) {
    return (
      <Panel position="top-right" className="tree-panel merge-panel hint">
        Ctrl+クリックで統合する枝を選択
      </Panel>
    );
  }
  return (
    <Panel position="top-right" className="tree-panel merge-panel">
      <div className="merge-panel-row">
        <span>統合する枝: {selection.length}件</span>
        <button className="primary" disabled={busy || selection.length < 2} onClick={() => setOpen((v) => !v)}>
          統合…
        </button>
        <button
          onClick={() => {
            setOpen(false);
            clearMergeSelection();
          }}
        >
          選択解除
        </button>
      </div>
      {selection.length < 2 && <div className="merge-panel-note">2つ以上の枝を選んでください</div>}
      {open && selection.length >= 2 && (
        <div className="merge-panel-form">
          <textarea
            rows={3}
            value={instruction}
            placeholder="統合のしかたの指示（空欄なら「各枝の内容を1つにまとめる」）&#10;例: 比較表にして / 要件定義書の形式で"
            onChange={(e) => setInstruction(e.target.value)}
          />
          <div className="merge-panel-note">各枝を要約してから統合します（枝の数＋α 回 Claude を呼び出します）</div>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              void merge(instruction);
              setInstruction('');
            }}
          >
            要約して統合
          </button>
        </div>
      )}
    </Panel>
  );
}

function Flow() {
  const nodes = useStore((s) => s.nodes);
  const selectedId = useStore((s) => s.selectedId);
  const collapsed = useStore((s) => s.collapsed);
  const hideOptionsByDefault = useStore((s) => s.hideOptionsByDefault);
  const optionsHidden = useStore((s) => s.optionsHidden);
  const currentId = useStore((s) => s.currentId);
  const mergeSelection = useStore((s) => s.mergeSelection);
  const select = useStore((s) => s.select);
  const toggleMergeSelection = useStore((s) => s.toggleMergeSelection);
  const { setCenter, getZoom, getViewport, setViewport } = useReactFlow();

  const { flowNodes, flowEdges } = useMemo(
    () => layout(nodes, selectedId, collapsed, { hideOptionsByDefault, optionsHidden }, mergeSelection),
    [nodes, selectedId, collapsed, hideOptionsByDefault, optionsHidden, mergeSelection],
  );

  // 折りたたみでレイアウトが変わっても、操作したノードが画面上で動かないよう視点をずらす
  const flowNodesRef = useRef(flowNodes);
  const anchor = useRef<{ id: string; x: number; y: number } | null>(null);
  const keepInPlace = useCallback((id: string) => {
    const n = flowNodesRef.current.find((f) => f.id === id);
    anchor.current = n ? { id, ...n.position } : null;
  }, []);
  useLayoutEffect(() => {
    flowNodesRef.current = flowNodes;
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    const n = flowNodes.find((f) => f.id === a.id);
    if (!n) return;
    const vp = getViewport();
    setViewport({ x: vp.x - (n.position.x - a.x) * vp.zoom, y: vp.y - (n.position.y - a.y) * vp.zoom, zoom: vp.zoom });
  }, [flowNodes, getViewport, setViewport]);

  // 選択ノードを中央へ（会話を開いた直後は読める倍率に戻す）
  const lastConversation = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 選択が変わったときだけ動かしたい（ノードの再配置では動かさない）
  useEffect(() => {
    const n = flowNodes.find((f) => f.id === selectedId);
    if (!n) return;
    const opened = lastConversation.current !== currentId;
    lastConversation.current = currentId;
    setCenter(n.position.x + NODE_W / 2, n.position.y + NODE_H / 2, {
      zoom: opened ? 0.9 : getZoom(),
      duration: opened ? 0 : 300,
    });
  }, [selectedId, currentId]);

  return (
    <KeepInPlaceContext.Provider value={keepInPlace}>
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodeClick={(e, n) => (e.ctrlKey || e.metaKey ? toggleMergeSelection(n.id) : select(n.id))}
        nodesConnectable={false}
        minZoom={0.1}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={24} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeClassName={minimapClass} nodeBorderRadius={6} />
        <OptionsPanel />
        <MergePanel />
      </ReactFlow>
    </KeepInPlaceContext.Provider>
  );
}

export function TreeView() {
  const isEmpty = useStore((s) => Object.keys(s.nodes).length === 0);
  if (isEmpty) return <div className="tree-empty">最初のメッセージを送ると、ここに会話のツリーが表示されます。</div>;
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  );
}
