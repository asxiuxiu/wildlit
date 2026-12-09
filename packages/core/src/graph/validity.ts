/**
 * 有效性计算（ARCHITECTURE §4.3）：
 *   content_hash(node)  = h(type | title | summary | sorted(evidence quotes) | attrs)
 *   children_hash(node) = h(sorted([(edge.type, content_hash(child), children_hash(child))]))
 *   validity            = 写入时记录的 children_hash 与当前重算值相同 ? fresh : potentially_stale
 *
 * 读取时算，不入库；没有子节点时 children_hash 为空串。
 * 子节点只沿「包含」关系（contains）取：上层聚合依赖下层内容，叙事关系（承接、因果等）不构成依赖。
 * 哈希只用于变化检测，不做安全用途，因此用两路 53 位非加密哈希拼成 26 位十六进制。
 */

export const CHILD_RELATION = 'contains';

function cyrb53(input: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function stableHash(input: string): string {
  return cyrb53(input, 0).toString(16).padStart(14, '0') + cyrb53(input, 0x9e3779b9).toString(16).padStart(14, '0');
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export interface HashableNode {
  type: string;
  title: string;
  summary: string;
  attrs: unknown;
  quotes: string[];
}

export function contentHash(node: HashableNode): string {
  return stableHash([node.type, node.title, node.summary, canonical([...node.quotes].sort()), canonical(node.attrs)].join('|'));
}

export interface ChildLink {
  edgeType: string;
  contentHash: string;
  childrenHash: string;
}

export function childrenHash(children: ChildLink[]): string {
  if (children.length === 0) return '';
  const parts = children.map((child) => `${child.edgeType}:${child.contentHash}:${child.childrenHash}`).sort();
  return stableHash(parts.join(';'));
}

export interface ValidityInput {
  id: string;
  storedChildrenHash: string;
  content: HashableNode;
}

export interface ValidityEdge {
  from: string;
  to: string;
  type: string;
}

/**
 * 对整张图计算每个节点的有效性。子链深度上限 8，超出视为数据异常并抛错，不静默截断。
 */
export function computeValidity(nodes: ValidityInput[], edges: ValidityEdge[]): Map<string, 'fresh' | 'potentially_stale'> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childEdges = new Map<string, ValidityEdge[]>();
  for (const edge of edges) {
    if (edge.type !== CHILD_RELATION || !byId.has(edge.from) || !byId.has(edge.to)) continue;
    const list = childEdges.get(edge.from) ?? [];
    list.push(edge);
    childEdges.set(edge.from, list);
  }
  const contentCache = new Map<string, string>();
  const childrenCache = new Map<string, string>();
  const content = (id: string): string => {
    let value = contentCache.get(id);
    if (value === undefined) {
      value = contentHash(byId.get(id)!.content);
      contentCache.set(id, value);
    }
    return value;
  };
  const children = (id: string, depth: number): string => {
    const cached = childrenCache.get(id);
    if (cached !== undefined) return cached;
    if (depth > 8) throw new Error('GRAPH_TOO_DEEP');
    const links = (childEdges.get(id) ?? []).map((edge) => ({ edgeType: edge.type, contentHash: content(edge.to), childrenHash: children(edge.to, depth + 1) }));
    const value = childrenHash(links);
    childrenCache.set(id, value);
    return value;
  };
  const result = new Map<string, 'fresh' | 'potentially_stale'>();
  for (const node of nodes) result.set(node.id, children(node.id, 0) === node.storedChildrenHash ? 'fresh' : 'potentially_stale');
  return result;
}
