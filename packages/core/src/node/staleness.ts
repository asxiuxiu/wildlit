import { CHILD_RELATION, childrenHash, contentHash, type HashableNode } from '../graph/validity';

/**
 * 失效计算（S4 §五）。
 *
 * 上层只看「下层的内容」和「下层自己记录的子快照」，不看下层当前重算的值：
 *   link(child)    = (edge.type, content_hash(child), stored_children_hash(child))
 *   children(node) = h(sorted(link(child) for child in contains(node)))
 * 这样孙节点变化只让子节点可能过期，父节点不受影响；用户确认子节点仍有效（更新子节点的记录值）后，
 * 父节点才出现提示——失效只向上传播一层，用户逐层确认，不会把整棵树染红。
 *
 * 读取时算，不入库；children_seen 记录写入时各下层的 link，用来指出是哪几个下层变了。
 */

export interface StalenessNode {
  id: string;
  storedChildrenHash: string;
  /** 记录 storedChildrenHash 时各下层的 link 哈希；旧数据为空对象 */
  childrenSeen: Record<string, string>;
  content: HashableNode;
}

export interface StalenessEdge {
  from: string;
  to: string;
  type: string;
}

export interface Staleness {
  validity: 'fresh' | 'potentially_stale';
  /** 记录以来变化（含新增、移除）的下层节点 id；无法逐个指出时为 null */
  changedChildren: string[] | null;
  /** 当前下层快照：确认仍有效时原样写回 */
  currentHash: string;
  currentSeen: Record<string, string>;
}

const MAX_DEPTH = 8;

export function linkHash(edgeType: string, child: { content: HashableNode; storedChildrenHash: string }): string {
  return childrenHash([{ edgeType, contentHash: contentHash(child.content), childrenHash: child.storedChildrenHash }]);
}

/** 包含链深度上限 8（ARCHITECTURE §3.3），超出或成环视为数据异常并报错，不静默截断 */
function assertDepth(childEdges: Map<string, StalenessEdge[]>): void {
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) throw new Error('GRAPH_TOO_DEEP');
    visiting.add(id);
    let value = 0;
    for (const edge of childEdges.get(id) ?? []) value = Math.max(value, walk(edge.to) + 1);
    visiting.delete(id);
    if (value > MAX_DEPTH) throw new Error('GRAPH_TOO_DEEP');
    depth.set(id, value);
    return value;
  };
  for (const id of childEdges.keys()) walk(id);
}

export function computeStaleness(nodes: StalenessNode[], edges: StalenessEdge[]): Map<string, Staleness> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childEdges = new Map<string, StalenessEdge[]>();
  for (const edge of edges) {
    if (edge.type !== CHILD_RELATION || !byId.has(edge.from) || !byId.has(edge.to)) continue;
    const list = childEdges.get(edge.from) ?? [];
    list.push(edge);
    childEdges.set(edge.from, list);
  }
  assertDepth(childEdges);

  const result = new Map<string, Staleness>();
  for (const node of nodes) {
    const links = (childEdges.get(node.id) ?? []).map((edge) => {
      const child = byId.get(edge.to)!;
      return { id: child.id, link: { edgeType: edge.type, contentHash: contentHash(child.content), childrenHash: child.storedChildrenHash } };
    });
    const currentHash = childrenHash(links.map((item) => item.link));
    const currentSeen: Record<string, string> = {};
    for (const item of links) currentSeen[item.id] = childrenHash([item.link]);
    if (currentHash === node.storedChildrenHash) {
      result.set(node.id, { validity: 'fresh', changedChildren: [], currentHash, currentSeen });
      continue;
    }
    const seen = node.childrenSeen;
    const known = Object.keys(seen).length > 0 || node.storedChildrenHash === '';
    let changedChildren: string[] | null = null;
    if (known) {
      const ids = new Set([...Object.keys(seen), ...Object.keys(currentSeen)]);
      changedChildren = [...ids].filter((id) => seen[id] !== currentSeen[id]).sort();
    }
    result.set(node.id, { validity: 'potentially_stale', changedChildren, currentHash, currentSeen });
  }
  return result;
}

export interface ValidityInput {
  id: string;
  storedChildrenHash: string;
  content: HashableNode;
  childrenSeen?: Record<string, string>;
}

export type ValidityEdge = StalenessEdge;

/** 只要有效性时的简写 */
export function computeValidity(nodes: ValidityInput[], edges: ValidityEdge[]): Map<string, 'fresh' | 'potentially_stale'> {
  const staleness = computeStaleness(nodes.map((node) => ({ ...node, childrenSeen: node.childrenSeen ?? {} })), edges);
  return new Map([...staleness].map(([id, item]) => [id, item.validity]));
}
