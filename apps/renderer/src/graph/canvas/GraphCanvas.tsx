import { modifier } from '../../lib/shortcut';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  getNodesBounds,
  getViewportForBounds,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type NodeChangeset,
  type OnMove,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { layoutKey, toSceneFlow, type SceneFlow, type SemanticGraph } from '@inkframe/shared';
import { useViewState } from '../data';
import { estimateHeight, layoutInWorker, NODE_WIDTH, LAYER_GAP, placeNew, type Positions } from '../layout';
import type { InflightCall } from '../live';
import { useGraphUi } from '../state';
import { NodeCard, type NodeCardNode } from './NodeCard';
import { PlaceholderNode, type PlaceholderNodeType } from './PlaceholderNode';
import { SemanticEdge, type SemanticEdgeType } from './EdgeStyle';

const nodeTypes = { card: NodeCard, pending: PlaceholderNode };
const edgeTypes = { semantic: SemanticEdge };
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2;
// React Flow 13 的数值留白按整像素取整，百分比要显式带单位。
const VIEW_PADDING = '4%';
const ENTER_MS = 200;

// 只安排初始位置。已有的拖动坐标始终优先，布局不写进作品内容。
function planPositions(graph: SemanticGraph): Positions {
  const positions: Positions = {};
  const step = NODE_WIDTH + LAYER_GAP;
  if (graph.nodes[0]?.type === 'idea') {
    const branches = ['', ...new Set(graph.nodes.map(n => String(n.attrs?.branch ?? '')).filter(Boolean))];
    const heights = new Map<number,number>();
    for (const node of graph.nodes) {
      const source = graph.edges.find(e => e.to === node.id && positions[e.from]);
      const x = node.attrs?.branch ? branches.indexOf(String(node.attrs.branch)) : source ? 1 + Math.round(positions[source.from]![0] / step) : 0;
      const y = heights.get(x) ?? 0;
      positions[node.id] = [x * step, y];
      heights.set(x, y + estimateHeight(node.title) + 72);
    }
    return positions;
  }
  const theme = graph.nodes.find(node => node.type === 'theme');
  const decision = graph.nodes.find(node => node.type === 'scene' && graph.edges.some(edge => edge.to === node.id && edge.type === 'causes'));
  if (theme && decision) {
    // 命题下并列两个人物和规则，汇聚到选择，沿同一列看到后果。
    const place = (id: string | undefined, col: number, row: number) => {
      if (id) positions[id] = [col * step, row * 152];
    };
    const first = (type: string) => graph.nodes.find(node => node.type === type)?.id;
    place(first('story'), 0, 0);
    place(theme.id, 1, 0);
    place(first('world'), 0, 1);
    graph.nodes.filter(node => node.type === 'character').slice(0, 2).forEach((node, i) => place(node.id, i + 1, 1));
    place(decision.id, 1, 2);
    place(graph.edges.find(edge => edge.from === decision.id && edge.type === 'foreshadows' && !positions[edge.to])?.to, 1, 3);
    graph.nodes.filter(node => !positions[node.id])
      .sort((a, b) => (a.chapterOrdinal ?? Infinity) - (b.chapterOrdinal ?? Infinity))
      .forEach((node, i) => place(node.id, -1, i));
    return positions;
  }
  const columns = [
    graph.nodes.filter(node => node.type === 'story' || node.type === 'promise'),
    graph.nodes.filter(node => node.type !== 'story' && node.type !== 'promise')
      .sort((a, b) => (a.chapterOrdinal ?? Infinity) - (b.chapterOrdinal ?? Infinity)),
  ];
  columns.forEach((column, index) => {
    let y = 0;
    for (const node of column) {
      positions[node.id] = [index * (NODE_WIDTH + LAYER_GAP), y];
      y += estimateHeight(node.title) + 52;
    }
  });
  return positions;
}

export interface GraphCanvasProps {
  planning?: boolean;
  runId: string;
  /** 筛选后的图（只决定显示哪些节点） */
  graph: SemanticGraph;
  /** 全图：坐标为全部节点计算，筛选不重排 */
  fullGraph: SemanticGraph;
  selection: string | null;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  inflight: InflightCall[];
  handoff: Record<string, string>;
  live: boolean;
  initialViewport: Viewport | null;
}

export function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

type FlowNode = NodeCardNode | PlaceholderNodeType;

function CanvasInner({ planning = false, runId, graph, fullGraph, selection, onSelect, onOpen, inflight, handoff, live, initialViewport }: GraphCanvasProps) {
  const rf = useReactFlow<FlowNode, SemanticEdgeType>();
  const key = layoutKey('flow', { kind: 'run', runId });
  const view = useViewState(key);
  const savePositions = view.save;
  const canUseMinimap = !planning || graph.nodes.length > 6;
  const minimap = useGraphUi((state) => state.minimap);
  const setMinimap = useGraphUi((state) => state.setMinimap);
  const follow = useGraphUi((state) => state.follow);
  const setFollow = useGraphUi((state) => state.setFollow);
  const setCanvas = useGraphUi((state) => state.setCanvas);
  const picks = useGraphUi((state) => state.picks);
  const pickSet = useMemo(() => new Set(picks), [picks]);
  const [positions, setPositions] = useState<Positions | null>(null);
  const [zoom, setZoom] = useState(initialViewport?.zoom ?? 1);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const selectedEdge = graph.edges.find((edge) => edge.id === selectedEdgeId);
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [entering, setEntering] = useState<Set<string>>(() => new Set());
  const known = useRef<Set<string> | null>(null);
  const userMoved = useRef(false);
  const userDragged = useRef(false);
  const positionsRef = useRef<Positions | null>(null);
  const latestFlow = useRef<{ flow: SceneFlow; titles: Record<string, string>; place: Array<{ id: string; chapterOrdinal: number | null; height: number }> } | null>(null);
  const pendingPositions = useRef<Positions>({});
  const laidOut = useRef(false);
  const firstPlanFit = useRef(false);
  const wrapper = useRef<HTMLDivElement>(null);

  positionsRef.current = positions;

  /** 坐标补间：节点与连线一起平滑移动；减少动态效果时直接落位 */
  const tween = useCallback((target: Positions, done: () => void) => {
    const start = positionsRef.current ?? target;
    const reduce = document.documentElement.dataset.motion === 'reduce';
    if (reduce) { setPositions(target); done(); return; }
    const began = performance.now();
    const duration = 380;
    const step = (now: number): void => {
      const t = Math.min(1, (now - began) / duration);
      const k = 1 - Math.pow(1 - t, 3);
      const frame: Positions = {};
      for (const [id, [tx, ty]] of Object.entries(target)) {
        const [sx, sy] = start[id] ?? [tx, ty];
        frame[id] = [Math.round(sx + (tx - sx) * k), Math.round(sy + (ty - sy) * k)];
      }
      setPositions(frame);
      if (t < 1) window.requestAnimationFrame(step);
      else done();
    };
    window.requestAnimationFrame(step);
  }, []);

  const fullFlow = useMemo(() => toSceneFlow(fullGraph), [fullGraph]);
  const titles = useMemo(() => Object.fromEntries(fullGraph.nodes.map((node) => [node.id, node.title])), [fullGraph]);
  const heights = useMemo(() => new Map(fullGraph.nodes.map((node) => [node.id, estimateHeight(node.title)])), [fullGraph]);
  const placeInput = useMemo(() => fullFlow.nodes.map((node) => ({ id: node.id, chapterOrdinal: node.chapterOrdinal, height: heights.get(node.id) ?? 76 })), [fullFlow, heights]);
  latestFlow.current = { flow: fullFlow, titles, place: placeInput };

  // 首次：读库命中直接用；未命中才在 worker 里布局并写库
  useEffect(() => {
    if (!view.loaded || laidOut.current) return;
    laidOut.current = true;
    const saved = view.state?.positions ?? {};
    if (Object.keys(saved).length > 0 || fullFlow.nodes.length === 0) {
      const placed = placeNew(saved, placeInput);
      setPositions(placed);
      if (Object.keys(placed).length !== Object.keys(saved).length) view.save({ positions: placed });
      return;
    }
    firstPlanFit.current = planning && !initialViewport;
    let cancelled = false;
    const layout = planning ? Promise.resolve(planPositions(fullGraph)) : layoutInWorker(fullFlow, titles);
    void layout.then((computed) => {
      if (cancelled) return;
      const placed = placeNew(computed, placeInput);
      setPositions(placed);
      view.save({ positions: placed });
      if (!initialViewport) {
        window.requestAnimationFrame(() => {
          void rf.fitView({ padding: VIEW_PADDING, maxZoom: 1, duration: 0 }).then(() => {
            // 首次布局后的视口也写库，下次打开直接还原
            const viewport = rf.getViewport();
            setZoom(viewport.zoom);
            setCanvas({ zoom: viewport.zoom, x: viewport.x, y: viewport.y });
            view.save({ viewport: { zoom: viewport.zoom, panX: viewport.x, panY: viewport.y } });
          });
        });
      }
    });
    return () => { cancelled = true; };
  }, [view.loaded]);

  // 之后：只为新增节点增量放置，已有坐标不动
  useEffect(() => {
    if (!positions) return;
    const missing = placeInput.filter((node) => !positions[node.id]);
    if (missing.length === 0) return;
    const inherited: Positions = { ...positions };
    for (const [callId, nodeId] of Object.entries(handoff)) {
      const slot = pendingPositions.current[`pending:${callId}`];
      if (slot && !inherited[nodeId]) inherited[nodeId] = slot;
    }
    const placed = placeNew(inherited, placeInput, planning ? fullGraph.nodes[0]?.id : undefined);
    setPositions(placed);
    view.save({ positions: placed });
    if (planning) {
      if (fullGraph.nodes.length <= 6) {
        window.requestAnimationFrame(() => { void rf.fitView({ padding: VIEW_PADDING, maxZoom: 1, duration: 180 }); });
        return;
      }
      const target = placed[missing[0]!.id]!;
      void rf.setCenter(target[0] + NODE_WIDTH / 2, target[1] + 40, { zoom: rf.getZoom(), duration: 180 });
    }
  }, [placeInput, handoff]);

  // 记录哪些节点是本次打开之后才出现的，用于原地淡入
  useEffect(() => {
    if (!positions) return;
    const ids = fullGraph.nodes.map((node) => node.id);
    if (!known.current) {
      known.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !known.current!.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) known.current.add(id);
    setEntering((current) => new Set([...current, ...fresh]));
    window.setTimeout(() => setEntering((current) => {
      const next = new Set(current);
      for (const id of fresh) next.delete(id);
      return next;
    }), ENTER_MS + 40);
    // 自动滚入视野：只在运行中、开关打开、且本次运行用户没有手动平移/缩放过时
    const target = positions[fresh.at(-1)!];
    if (live && follow && !userMoved.current && target && wrapper.current) {
      const { x, y, zoom: current } = rf.getViewport();
      const rect = wrapper.current.getBoundingClientRect();
      const sx = target[0] * current + x;
      const sy = target[1] * current + y;
      const inView = sx > 24 && sy > 24 && sx + 184 * current < rect.width - 24 && sy + 96 * current < rect.height - 24;
      if (!inView) void rf.setCenter(target[0] + 92, target[1] + 40, { zoom: current, duration: 260 });
    }
  }, [fullGraph, positions]);

  const typeLabels = useMemo(() => Object.fromEntries(fullGraph.nodes.map((node) => [node.type, node.typeLabel])), [fullGraph]);
  const pendingCalls = useMemo(() => inflight.filter((call) => call.tool === 'create_node'), [inflight]);

  // 占位节点排在最近创建的节点所在列下方，实体节点接替同一位置
  const placeholderPositions = useMemo(() => {
    if (!positions) return {};
    const lastCreated = [...fullGraph.nodes].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).at(-1)?.id;
    let base: Positions = { ...positions };
    for (const call of pendingCalls) {
      const id = `pending:${call.callId}`;
      if (pendingPositions.current[id]) {
        base[id] = pendingPositions.current[id]!;
        continue;
      }
      const title = String((call.args as { title?: unknown })?.title ?? '');
      base = placeNew(base, [...placeInput, { id, chapterOrdinal: null, height: estimateHeight(title) }], lastCreated);
      pendingPositions.current[id] = base[id]!;
    }
    return base;
  }, [pendingCalls, positions, fullGraph, placeInput]);

  const evidenceStats = useMemo(() => {
    const stats = new Map<string, { total: number; located: number }>();
    for (const node of graph.nodes) {
      const list = graph.evidence[node.id] ?? [];
      stats.set(node.id, { total: list.length, located: list.filter((item) => item.located).length });
    }
    return stats;
  }, [graph]);

  const relatedIds = useMemo(() => {
    const set = new Set<string>();
    if (!selection) return set;
    for (const edge of graph.edges) {
      if (edge.from === selection) set.add(edge.to);
      if (edge.to === selection) set.add(edge.from);
    }
    return set;
  }, [graph, selection]);

  const nodes = useMemo<FlowNode[]>(() => {
    if (!positions) return [];
    const cards: FlowNode[] = graph.nodes.filter((node) => positions[node.id]).map((node) => {
      const stats = evidenceStats.get(node.id) ?? { total: 0, located: 0 };
      const [x, y] = positions[node.id]!;
      return {
        id: node.id,
        type: 'card' as const,
        position: { x, y },
        ...(measured[node.id] ? { measured: measured[node.id] } : {}),
        selected: node.id === selection,
        data: { node, planning, evidenceTotal: stats.total, evidenceLocated: stats.located, entering: entering.has(node.id), related: relatedIds.has(node.id), picked: !planning && pickSet.has(node.id) },
        ariaLabel: `${node.typeLabel}：${node.title}`,
      };
    });
    const pending: FlowNode[] = pendingCalls.map((call) => {
      const id = `pending:${call.callId}`;
      const [x, y] = placeholderPositions[id] ?? [0, 0];
      const args = (call.args ?? {}) as { type?: unknown; title?: unknown };
      return {
        id,
        type: 'pending' as const,
        position: { x, y },
        ...(measured[id] ? { measured: measured[id] } : {}),
        selectable: false,
        draggable: false,
        focusable: false,
        data: { typeLabel: typeLabels[String(args.type)] ?? '新卡片', title: String(args.title ?? '') },
      };
    });
    return [...cards, ...pending];
  }, [planning, graph, positions, measured, selection, evidenceStats, entering, relatedIds, pickSet, pendingCalls, placeholderPositions, typeLabels]);

  const edges = useMemo<SemanticEdgeType[]>(() => {
    const visible = new Set(nodes.map((node) => node.id));
    const at = new Map(nodes.map((node) => [node.id, node.position]));
    const boxes = nodes.map((item) => ({
      ...item.position,
      width: measured[item.id]?.width ?? NODE_WIDTH,
      height: measured[item.id]?.height ?? heights.get(item.id) ?? 76,
    }));
    /** 按两端相对位置选连接点：向右走右→左，回指走左→右，同列上下走下→上，避免绕圈 */
    const ports = (from: string, to: string): { sourceHandle: string; targetHandle: string } => {
      const a = at.get(from);
      const b = at.get(to);
      if (!a || !b) return { sourceHandle: 'r', targetHandle: 'l' };
      const dx = b.x - a.x;
      if (dx > 92) return { sourceHandle: 'r', targetHandle: 'l' };
      if (dx < -92) return { sourceHandle: 'lt', targetHandle: 'rt' };
      return b.y >= a.y ? { sourceHandle: 'bs', targetHandle: 't' } : { sourceHandle: 'ts', targetHandle: 'bt' };
    };
    return graph.edges.filter((edge) => visible.has(edge.from) && visible.has(edge.to) && edge.from !== edge.to).map((edge) => {
      const highlighted = selectedEdge ? edge.id === selectedEdge.id : selection !== null && (edge.from === selection || edge.to === selection);
      const muted = !planning && Boolean(selectedEdge || selection) && !highlighted;
      return {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        ...ports(edge.from, edge.to),
        type: 'semantic' as const,
        selectable: true,
        focusable: false,
        zIndex: highlighted ? 1 : 0,
        data: { label: edge.typeLabel, note: edge.note, highlighted, muted, boxes },
        markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: highlighted ? 'var(--if-accent)' : 'var(--if-border-strong)' },
      };
    });
  }, [planning, graph, nodes, selection, selectedEdge, measured, heights]);

  const onNodesChange = useCallback((changeset: NodeChangeset<FlowNode>) => {
    const changes = changeset.toArray();
    const sized = changes.filter((change) => change.type === 'dimensions' && change.dimensions);
    if (sized.length > 0) {
      setMeasured((current) => {
        const next = { ...current };
        for (const change of sized) if (change.type === 'dimensions' && change.dimensions) next[change.id] = change.dimensions;
        return next;
      });
    }
    const moved = changes.filter((change) => change.type === 'position' && change.position && !change.id.startsWith('pending:'));
    if (moved.length === 0) return;
    setPositions((current) => {
      if (!current) return current;
      const next = { ...current };
      for (const change of moved) if (change.type === 'position' && change.position) next[change.id] = [Math.round(change.position.x), Math.round(change.position.y)];
      return next;
    });
  }, []);

  // 首次排布要等节点实际尺寸写入，再适应窗口，避免长标题或缩放切换裁掉边缘。
  useEffect(() => {
    if (!firstPlanFit.current || !graph.nodes.length || graph.nodes.some(n => !measured[n.id])) return;
    const frame = requestAnimationFrame(() => {
      firstPlanFit.current = false;
      if (!userMoved.current) void rf.fitView({ padding: VIEW_PADDING, maxZoom: 1, duration: 0 });
    });
    return () => cancelAnimationFrame(frame);
  },[graph.nodes,measured,rf]);

  const onNodeDragStop = useCallback(() => {
    userDragged.current = true;
    setPositions((current) => {
      if (current) view.save({ positions: current });
      return current;
    });
  }, [view]);

  const onMoveStart: OnMove = useCallback((event) => {
    // 只有用户手势带 event；程序滚动（自动跟随、恢复）不算手动平移
    if (event) userMoved.current = true;
  }, []);

  const onMove: OnMove = useCallback((_event, viewport) => setZoom(viewport.zoom), []);

  const onMoveEnd: OnMove = useCallback((_event, viewport) => {
    setCanvas({ zoom: viewport.zoom, x: viewport.x, y: viewport.y });
    view.save({ viewport: { zoom: viewport.zoom, panX: viewport.x, panY: viewport.y } });
  }, [setCanvas, view]);

  const fit = useCallback(() => void rf.fitView({ padding: VIEW_PADDING, maxZoom: 1.2, duration: 220 }), [rf]);

  /**
   * 运行中逐个到达的节点只做增量放置，是临时坐标。运行结束时（且用户没有拖动过节点）
   * 用完整的节点与关系做一次分层布局，以过渡动画落位并写库；之后坐标只读库、不再重排。
   */
  const wasLive = useRef(live);
  useEffect(() => {
    const ended = wasLive.current && !live;
    wasLive.current = live;
    if (!ended) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const latest = latestFlow.current;
      if (cancelled || !latest || latest.flow.nodes.length === 0) return;
      const fit = (final?: Positions): void => {
        const box = wrapper.current;
        if (userMoved.current || !box?.clientWidth || !box.clientHeight) return;
        // 动画结束时，React Flow 里的坐标可能仍是上一帧。按终点计算视口，跳过临时占位卡。
        const cards = rf.getNodes().filter(node => node.type === 'card').map(node => {
          const point = final?.[node.id];
          return point ? { ...node, position: { x: point[0], y: point[1] } } : node;
        });
        if (!cards.length) return;
        const viewport = getViewportForBounds(getNodesBounds(cards), box.clientWidth, box.clientHeight, MIN_ZOOM, 1, VIEW_PADDING);
        void rf.setViewport(viewport, { duration: document.documentElement.dataset.motion === 'reduce' ? 0 : 320 });
      };
      if (userDragged.current) { fit(); return; }
      void layoutInWorker(latest.flow, latest.titles).then((computed) => {
        if (cancelled || userDragged.current) return;
        const placed = placeNew(computed, latest.place);
        savePositions({ positions: placed });
        tween(placed, () => { if (!cancelled) fit(placed); });
      });
    }, 700);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [live, rf, savePositions, tween]);

  /** 方向键在节点间移动选中：按方向找最近的节点 */
  const moveSelection = useCallback((dx: number, dy: number) => {
    const cards = nodes.filter((node) => node.type === 'card');
    if (cards.length === 0) return;
    const current = cards.find((node) => node.id === selection);
    if (!current) {
      onSelect(cards[0]!.id);
      return;
    }
    let best: { id: string; score: number } | null = null;
    for (const node of cards) {
      if (node.id === current.id) continue;
      const vx = node.position.x - current.position.x;
      const vy = node.position.y - current.position.y;
      const along = vx * dx + vy * dy;
      if (along <= 4) continue;
      const across = Math.abs(vx * dy - vy * dx);
      const score = along + across * 2.5;
      if (!best || score < best.score) best = { id: node.id, score };
    }
    if (!best) return;
    onSelect(best.id);
    const target = cards.find((node) => node.id === best!.id)!;
    const { zoom: currentZoom, x, y } = rf.getViewport();
    const rect = wrapper.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = target.position.x * currentZoom + x;
    const sy = target.position.y * currentZoom + y;
    if (sx < 16 || sy < 16 || sx + 184 * currentZoom > rect.width - 16 || sy + 96 * currentZoom > rect.height - 16) {
      void rf.setCenter(target.position.x + 92, target.position.y + 40, { zoom: currentZoom, duration: 180 });
    }
  }, [nodes, selection, onSelect, rf]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key === '0') { event.preventDefault(); fit(); return; }
    if (mod && (event.key === '=' || event.key === '+')) { event.preventDefault(); void rf.zoomIn({ duration: 120 }); return; }
    if (mod && event.key === '-') { event.preventDefault(); void rf.zoomOut({ duration: 120 }); return; }
    if (mod || event.altKey) return;
    const dirs: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
    const dir = dirs[event.key];
    if (dir) { event.preventDefault(); moveSelection(dir[0], dir[1]); return; }
    if (event.key === 'Enter' && selection) { event.preventDefault(); onOpen(selection); }
  };

  const defaultViewport = initialViewport
    ?? (view.state && view.state.viewport && Object.keys(view.state.positions).length > 0 ? { x: view.state.viewport.panX, y: view.state.viewport.panY, zoom: view.state.viewport.zoom } : undefined);

  if (!positions) {
    return (
      <div className="canvas-skeleton" aria-busy="true" aria-label="正在载入卡片位置">
        <div className="skeleton-card" /><div className="skeleton-card" /><div className="skeleton-card" />
      </div>
    );
  }

  return (
    <div className="graph-canvas" ref={wrapper} onKeyDown={onKeyDown} tabIndex={0} aria-label={`场景流程画布：方向键切换卡片，双击或 Enter 打开详情，${modifier}+0 缩放到全部可见`} data-testid="graph-canvas">
      <ReactFlow<FlowNode, SemanticEdgeType>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={(event, node) => {
          if (node.type !== 'card') return;
          setSelectedEdgeId(null);
          // Ctrl/Cmd+点击：多选，用来将所选节点带入积累
          if (!planning && (event.ctrlKey || event.metaKey)) useGraphUi.getState().togglePick(node.id);
          else onSelect(node.id);
        }}
        onNodeDoubleClick={(_event, node) => { if (node.type === 'card') onOpen(node.id); }}
        onEdgeClick={(_event, edge) => { setSelectedEdgeId(edge.id); }}
        onPaneClick={() => { setSelectedEdgeId(null); onSelect(null); }}
        onMoveStart={onMoveStart}
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        onInit={(instance) => { const viewport = instance.getViewport(); setZoom(viewport.zoom); setCanvas({ zoom: viewport.zoom, x: viewport.x, y: viewport.y }); }}
        defaultViewport={defaultViewport}
        fitView={!defaultViewport && fullFlow.nodes.length > 0}
        fitViewOptions={{ padding: VIEW_PADDING, maxZoom: 1 }}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        panOnScroll
        zoomOnScroll={false}
        zoomActivationKeyCode={['Control', 'Meta']}
        zoomOnDoubleClick={false}
        nodesConnectable={false}
        edgesFocusable={false}
        elementsSelectable
        disableKeyboardA11y
        onlyRenderVisibleElements={nodes.length > 60}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
      >
        {selectedEdge ? (
          <Panel position="top-right" className="edge-detail" aria-label="关系详情" data-testid="edge-detail">
            <div className="edge-detail-head"><b>{selectedEdge.typeLabel}</b><button type="button" className="btn-text" onClick={() => setSelectedEdgeId(null)}>关闭</button></div>
            <div className="edge-endpoints">
              {[selectedEdge.from, selectedEdge.to].map((id, index) => <button key={id} type="button" className="btn-text" onClick={() => { setSelectedEdgeId(null); onOpen(id); }}>{index === 0 ? '起点' : '终点'} · {titles[id]}</button>)}
            </div>
            {selectedEdge.note ? <p>{selectedEdge.note}</p> : null}
          </Panel>
        ) : null}
        {canUseMinimap && minimap ? (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            className="graph-minimap"
            nodeColor={(node) => (node.id === selection ? 'var(--if-accent)' : 'var(--if-border-strong)')}
            nodeStrokeWidth={0}
            nodeBorderRadius={6}
            style={{ width: 168, height: 108 }}
            maskColor="var(--minimap-mask)"
            ariaLabel="小地图"
          />
        ) : null}
        <Panel position="bottom-left" className="canvas-controls">
          <button type="button" className="canvas-btn" onClick={() => void rf.zoomOut({ duration: 120 })} aria-label="缩小" title={`缩小（${modifier}+-）`}>−</button>
          <span className="canvas-zoom mono" aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button type="button" className="canvas-btn" onClick={() => void rf.zoomIn({ duration: 120 })} aria-label="放大" title={`放大（${modifier}+=）`}>+</button>
          <span className="canvas-sep" />
          <button type="button" className="canvas-btn canvas-btn-text" onClick={fit} title={`${modifier}+0`}>缩放到全部可见</button>
          {canUseMinimap && <button type="button" className="canvas-btn canvas-btn-text canvas-btn-minimap" aria-pressed={minimap} onClick={() => setMinimap(!minimap)}>小地图</button>}
          {live ? <button type="button" className="canvas-btn canvas-btn-text" aria-pressed={follow} onClick={() => { setFollow(!follow); if (!follow) userMoved.current = false; }} title="新卡片出现时自动滚入视野；手动平移或缩放后本次运行不再自动滚动">跟随新卡片</button> : null}
        </Panel>
      </ReactFlow>
    </div>
  );
}
