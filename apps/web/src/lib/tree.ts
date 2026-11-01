import type { TreeNode } from '@claude-tree/shared';

export type NodeMap = Record<string, TreeNode>;

/** parentId → 子ノード一覧（作成順） */
export function childrenOf(nodes: NodeMap): Map<string | null, TreeNode[]> {
  const map = new Map<string | null, TreeNode[]>();
  for (const n of Object.values(nodes)) {
    const list = map.get(n.parentId) ?? [];
    list.push(n);
    map.set(n.parentId, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.createdAt - b.createdAt);
  return map;
}

/** ルート→指定ノードのパス */
export function pathTo(nodes: NodeMap, id: string | null): TreeNode[] {
  const path: TreeNode[] = [];
  let cur = id ? nodes[id] : undefined;
  while (cur) {
    path.unshift(cur);
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  return path;
}

/** 指定ノードから、最も新しい子を辿った末端（option は辿らない） */
export function latestLeaf(children: Map<string | null, TreeNode[]>, id: string): string {
  let cur = id;
  for (;;) {
    const kids = (children.get(cur) ?? []).filter((n) => n.role !== 'option');
    if (kids.length === 0) return cur;
    cur = kids[kids.length - 1].id;
  }
}

/** 兄弟（同じ親・同じ種類の発言）。option は兄弟切替の対象にしない */
export function siblingsOf(children: Map<string | null, TreeNode[]>, node: TreeNode): TreeNode[] {
  return (children.get(node.parentId) ?? []).filter((n) => n.role === node.role);
}

export function displaySummary(n: TreeNode): string {
  if (n.summary) return n.summary;
  if (n.status === 'streaming') return '生成中…';
  const text = n.content.replace(/\s+/g, ' ').trim();
  return text.length > 30 ? `${text.slice(0, 30)}…` : text || '(空)';
}
