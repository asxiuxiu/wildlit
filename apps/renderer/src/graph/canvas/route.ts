import { Position } from '@xyflow/react';

type Point = [number, number];
export interface RouteBox { x: number; y: number; width: number; height: number }

const lead = 14;
const clearance = 8;
const direction: Record<Position, Point> = {
  [Position.Left]: [-1, 0], [Position.Right]: [1, 0], [Position.Top]: [0, -1], [Position.Bottom]: [0, 1],
};

function offset(point: Point, side: Position): Point {
  const delta = direction[side];
  return [point[0] + delta[0] * lead, point[1] + delta[1] * lead];
}

function crosses(a: Point, b: Point, box: RouteBox): boolean {
  const left = box.x - clearance;
  const right = box.x + box.width + clearance;
  const top = box.y - clearance;
  const bottom = box.y + box.height + clearance;
  return a[0] === b[0]
    ? a[0] > left && a[0] < right && Math.min(a[1], b[1]) < bottom && Math.max(a[1], b[1]) > top
    : a[1] > top && a[1] < bottom && Math.min(a[0], b[0]) < right && Math.max(a[0], b[0]) > left;
}

function corridors(mid: number, values: number[]): number[] {
  return [...new Set([mid, ...values])].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid)).slice(0, 20);
}

/** Draw around measured card bounds after layout or manual dragging. */
export function routeEdge(source: Point, target: Point, from: Position, to: Position, boxes: RouteBox[]): [string, number, number] | null {
  const a = offset(source, from);
  const b = offset(target, to);
  const candidates: Point[][] = [];
  for (const x of corridors((a[0] + b[0]) / 2, boxes.flatMap((box) => [box.x - lead, box.x + box.width + lead]))) {
    candidates.push([a, [x, a[1]], [x, b[1]], b]);
  }
  for (const y of corridors((a[1] + b[1]) / 2, boxes.flatMap((box) => [box.y - lead, box.y + box.height + lead]))) {
    candidates.push([a, [a[0], y], [b[0], y], b]);
  }
  let best: Point[] | null = null;
  let shortest = Infinity;
  for (const points of candidates) {
    let cost = 0;
    for (let i = 1; i < points.length; i += 1) {
      const p = points[i - 1]!;
      const q = points[i]!;
      const length = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
      if (length === 0) continue;
      if (boxes.some((box) => crosses(p, q, box))) { cost = Infinity; break; }
      cost += length + 14;
    }
    if (cost < shortest) { shortest = cost; best = points; }
  }
  if (!best) return null;
  let longest = -1;
  let label: Point = a;
  for (let i = 1; i < best.length; i += 1) {
    const p = best[i - 1]!;
    const q = best[i]!;
    const length = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
    if (length > longest) { longest = length; label = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; }
  }
  // 相邻卡片高度相差几个像素时，中间的短折线会把标签挤到一侧。
  const dx = Math.abs(a[0] - b[0]);
  const dy = Math.abs(a[1] - b[1]);
  if (Math.min(dx, dy) <= 4 && shortest <= dx + dy + 3 * 14) {
    label = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }
  return [`M ${[source, ...best, target].map((point) => point.join(',')).join(' L ')}`, ...label];
}
