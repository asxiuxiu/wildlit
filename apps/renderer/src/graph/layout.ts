import type { SceneFlow } from '@inkframe/shared';
import type { LayoutRequest, LayoutResponse } from './workers/layout.worker';

export type Positions = Record<string, [number, number]>;

export const NODE_WIDTH = 184;
export const LAYER_GAP = 80;
export const NODE_GAP = 24;

/** 与 NodeCard 的 CSS 保持一致：一行标题 76px，两行 96px（最小 64px） */
export function estimateHeight(title: string): number {
  return title.length > 12 ? 96 : 76;
}

let worker: Promise<Worker> | null = null;
let seq = 0;
const pending = new Map<number, (positions: Positions) => void>();

/** elkjs 体积较大，首次需要布局时才加载 worker，不拖慢启动 */
function getWorker(): Promise<Worker> {
  if (!worker) {
    worker = import('./workers/layout.worker?worker&inline').then(({ default: LayoutWorker }) => {
      const instance = new LayoutWorker();
      instance.onmessage = (message: MessageEvent<LayoutResponse>) => {
        const resolve = pending.get(message.data.id);
        pending.delete(message.data.id);
        resolve?.(message.data.positions);
      };
      return instance;
    });
  }
  return worker;
}

/** 在 worker 里跑 elkjs 分层布局，不阻塞阅读与交互（GRAPH-036）。 */
export function layoutInWorker(flow: SceneFlow, titles: Record<string, string>): Promise<Positions> {
  const id = (seq += 1);
  const request: LayoutRequest = {
    id,
    nodes: flow.nodes.map((node) => ({ id: node.id, width: NODE_WIDTH, height: estimateHeight(titles[node.id] ?? ''), partition: node.chapterOrdinal ?? 100000 })),
    edges: flow.edges.map((edge) => ({ id: edge.id, from: edge.from, to: edge.to })),
  };
  return new Promise((resolve) => {
    pending.set(id, resolve);
    void getWorker().then((instance) => instance.postMessage(request));
  });
}

interface PlaceInput {
  id: string;
  chapterOrdinal: number | null;
  height: number;
}

/**
 * 增量放置：已有坐标一律不动，只给新节点找位置（S3 §六，护栏 S3-5）。
 * 同章节点叠在该章列的下方；新章接在前一章列的右侧。
 */
export function placeNew(existing: Positions, all: PlaceInput[], fallbackAnchor?: string): Positions {
  const next: Positions = { ...existing };
  const heights = new Map(all.map((item) => [item.id, item.height]));
  /** 候选位置与已有卡片重叠时向下让位，保证新节点不压住旧节点 */
  const settle = (id: string, x: number, y: number): [number, number] => {
    let top = y;
    const height = heights.get(id) ?? 76;
    for (let guard = 0; guard < 200; guard += 1) {
      const hit = Object.entries(next).find(([other, [ox, oy]]) => other !== id
        && x < ox + NODE_WIDTH && ox < x + NODE_WIDTH
        && top < oy + (heights.get(other) ?? 76) && oy < top + height);
      if (!hit) break;
      top = hit[1][1] + (heights.get(hit[0]) ?? 76) + NODE_GAP;
    }
    return [x, top];
  };
  const placed = (): PlaceInput[] => all.filter((node) => next[node.id] !== undefined);
  for (const node of all) {
    if (next[node.id]) continue;
    const current = placed();
    if (current.length === 0) {
      next[node.id] = [0, 0];
      continue;
    }
    const bottomOf = (list: PlaceInput[]): number => Math.max(...list.map((item) => next[item.id]![1] + item.height));
    const same = node.chapterOrdinal === null ? [] : current.filter((item) => item.chapterOrdinal === node.chapterOrdinal);
    if (same.length > 0) {
      next[node.id] = settle(node.id, Math.min(...same.map((item) => next[item.id]![0])), bottomOf(same) + NODE_GAP);
      continue;
    }
    const anchor = fallbackAnchor && next[fallbackAnchor] ? all.find((item) => item.id === fallbackAnchor) : undefined;
    if (node.chapterOrdinal === null && anchor) {
      const column = current.filter((item) => next[item.id]![0] === next[anchor.id]![0]);
      next[node.id] = settle(node.id, next[anchor.id]![0], bottomOf(column) + NODE_GAP);
      continue;
    }
    const top = Math.min(...current.map((item) => next[item.id]![1]));
    const before = node.chapterOrdinal === null ? current : current.filter((item) => item.chapterOrdinal !== null && item.chapterOrdinal < node.chapterOrdinal!);
    if (before.length > 0) {
      next[node.id] = settle(node.id, Math.max(...before.map((item) => next[item.id]![0])) + NODE_WIDTH + LAYER_GAP, top);
      continue;
    }
    next[node.id] = settle(node.id, Math.min(...current.map((item) => next[item.id]![0])) - NODE_WIDTH - LAYER_GAP, top);
  }
  return next;
}
