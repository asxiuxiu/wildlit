import ELK from 'elkjs/lib/elk.bundled.js';

export interface LayoutRequest {
  id: number;
  nodes: Array<{ id: string; width: number; height: number; partition: number }>;
  edges: Array<{ id: string; from: string; to: string }>;
}

export interface LayoutResponse {
  id: number;
  positions: Record<string, [number, number]>;
  error?: string;
}

const elk = new ELK();

/**
 * 章节按时间从左到右成列：相邻两章之间插入不可见的「闸门」节点（只参与布局，不渲染、不入库），
 * 前一章所有节点指向闸门、闸门指向后一章所有节点。回指更早章节的关系不参与分层，只照常绘制。
 */
function buildGraph(nodes: LayoutRequest['nodes'], edges: LayoutRequest['edges']) {
  const partitionOf = new Map(nodes.map((node) => [node.id, node.partition]));
  const partitions = [...new Set(nodes.map((node) => node.partition))].sort((a, b) => a - b);
  const children: Array<{ id: string; width: number; height: number }> = nodes.map((node) => ({ id: node.id, width: node.width, height: node.height }));
  const layoutEdges = edges
    .filter((edge) => (partitionOf.get(edge.from) ?? 0) <= (partitionOf.get(edge.to) ?? 0))
    .map((edge) => ({ id: edge.id, sources: [edge.from], targets: [edge.to] }));
  for (let i = 0; i < partitions.length - 1; i += 1) {
    const gate = `__gate_${i}`;
    children.push({ id: gate, width: 1, height: 1 });
    for (const node of nodes) {
      if (node.partition === partitions[i]) layoutEdges.push({ id: `${gate}_in_${node.id}`, sources: [node.id], targets: [gate] });
      if (node.partition === partitions[i + 1]) layoutEdges.push({ id: `${gate}_out_${node.id}`, sources: [gate], targets: [node.id] });
    }
  }
  return { children, edges: layoutEdges };
}

self.onmessage = async (message: MessageEvent<LayoutRequest>) => {
  const { id, nodes, edges } = message.data;
  try {
    const graph = buildGraph(nodes, edges);
    const result = await elk.layout({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.layered.spacing.nodeNodeBetweenLayers': '80',
        'elk.spacing.nodeNode': '24',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        // 只用节点坐标，不用 elk 的连线走向；大图降低交叉优化轮次，200 节点控制在 500 ms 内
        'elk.edgeRouting': 'POLYLINE',
        ...(nodes.length >= 80 ? { 'elk.layered.thoroughness': '1' } : {}),
      },
      ...graph,
    });
    const positions: Record<string, [number, number]> = {};
    for (const child of result.children ?? []) {
      if (child.id.startsWith('__gate_')) continue;
      positions[child.id] = [Math.round(child.x ?? 0), Math.round(child.y ?? 0)];
    }
    (self as unknown as Worker).postMessage({ id, positions } satisfies LayoutResponse);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, positions: {}, error: error instanceof Error ? error.message : String(error) } satisfies LayoutResponse);
  }
};
