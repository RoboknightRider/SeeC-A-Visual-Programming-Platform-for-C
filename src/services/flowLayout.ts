import { Position, type Edge, type Node } from '@xyflow/react';
import { NODE_REGISTRY } from '../components/Nodes';
import { GRID_SIZE } from './flowPorts';
import type { NodeLayout } from './settings';

export { GRID_SIZE };

export const snapToGrid = (val: number) => Math.round(val / GRID_SIZE) * GRID_SIZE;

const LAYOUT_CONFIG = {
  // Used until a node has been measured: about the size of a node with one row of fields.
  defaultNodeWidth: GRID_SIZE * 40,
  defaultNodeHeight: GRID_SIZE * 21,
  startX: GRID_SIZE * 3,
  startY: GRID_SIZE * 3,
  /** The empty space between a node and the one after it, everywhere and in both directions. */
  gap: GRID_SIZE * 6,
} as const;

const getRegistryItem = (node: Node) =>
  NODE_REGISTRY[(node.data as { type?: string } | undefined)?.type || (node.type as string)];

const readNumericSize = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const getNodeDimensions = (node: Node) => {
  const style = node.style as { width?: number | string; height?: number | string } | undefined;

  const width =
    readNumericSize(node.measured?.width) ??
    readNumericSize(node.width) ??
    readNumericSize(style?.width) ??
    LAYOUT_CONFIG.defaultNodeWidth;

  const height =
    readNumericSize(node.measured?.height) ??
    readNumericSize(node.height) ??
    readNumericSize(style?.height) ??
    LAYOUT_CONFIG.defaultNodeHeight;

  return { width, height };
};

/** Where a node's connections come in and go out; the node draws its handles there (NodeHelpers.tsx). */
export const handleSides = (direction: NodeLayout) => (direction === 'horizontal'
  ? { targetPosition: Position.Left, sourcePosition: Position.Right }
  : { targetPosition: Position.Top, sourcePosition: Position.Bottom });

/**
 * Lays nodes out so that every wire is one straight line and neighbours are always the same distance
 * apart. Vertical: each `next` chain is a column, and a body is a column of its own to the right of
 * its container (if/while...), starting level with it. Horizontal: the same with rows, and a body
 * is below its container.
 */
export const layoutCodeLike = (nodes: Node[], edges: Edge[], direction: NodeLayout = 'vertical') => {
  const horizontal = direction === 'horizontal';
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const nextBySource = new Map<string, string>();
  const bodyBySource = new Map<string, string>();
  const incomingCount = new Map<string, number>(nodes.map((node) => [node.id, 0]));

  edges.forEach((edge) => {
    incomingCount.set(edge.target, (incomingCount.get(edge.target) || 0) + 1);

    if (edge.sourceHandle === 'body') {
      bodyBySource.set(edge.source, edge.target);
      return;
    }

    if ((edge.sourceHandle === 'next' || !edge.sourceHandle) && !nextBySource.has(edge.source)) {
      nextBySource.set(edge.source, edge.target);
    }
  });

  const getRootSortWeight = (node: Node) => {
    const registryItem = getRegistryItem(node);
    if (registryItem?.hidePrevHandle) return 0;
    if (registryItem?.category === 'Structure') return 1;
    if (registryItem?.category === 'Control') return 2;
    return 3;
  };

  const sortedNodes = [...nodes].sort((a, b) => {
    const aPriority = getRootSortWeight(a);
    const bPriority = getRootSortWeight(b);

    if (aPriority !== bPriority) return aPriority - bPriority;
    if (a.position.y !== b.position.y) return a.position.y - b.position.y;
    if (a.position.x !== b.position.x) return a.position.x - b.position.x;
    return a.id.localeCompare(b.id);
  });

  const rootIds = sortedNodes
    .filter((node) => (incomingCount.get(node.id) || 0) === 0)
    .map((node) => node.id);

  const preferredRoots = sortedNodes
    .filter((node) => getRegistryItem(node)?.hidePrevHandle)
    .map((node) => node.id);

  const { startX, startY, gap } = LAYOUT_CONFIG;
  const positions = new Map<string, { x: number; y: number }>();
  /** The first node of each body: it is entered from its container's side. */
  const inBody = new Set<string>();

  /** Places a chain with everything inside its nodes; returns where it ends. */
  const placeChain = (startId: string, startX: number, startY: number): { right: number; bottom: number } => {
    let x = startX;
    let y = startY;
    let right = x;
    let bottom = y;
    for (let id: string | undefined = startId; id !== undefined && nodeById.has(id) && !positions.has(id); id = nextBySource.get(id)) {
      const { width, height } = getNodeDimensions(nodeById.get(id)!);
      positions.set(id, { x, y });
      let end = { right: x + width, bottom: y + height };
      const body = bodyBySource.get(id);
      if (body !== undefined && nodeById.has(body) && !positions.has(body)) {
        inBody.add(body);
        const inside = horizontal ? placeChain(body, x, end.bottom + gap) : placeChain(body, end.right + gap, y);
        end = { right: Math.max(end.right, inside.right), bottom: Math.max(end.bottom, inside.bottom) };
      }
      right = Math.max(right, end.right);
      bottom = Math.max(bottom, end.bottom);
      // The next node starts after the body, so nothing ends up on top of it.
      if (horizontal) x = end.right + gap;
      else y = end.bottom + gap;
    }
    return { right, bottom };
  };

  let y: number = startY;
  /** Horizontal: nodes that stand alone (Include, Define...) share a row. Where the next one goes, and how low the row reaches. */
  let shared: { x: number; bottom: number } | null = null;
  // Preferred roots first, then other roots, then anything left over (e.g. cycles).
  for (const id of [...preferredRoots, ...rootIds, ...sortedNodes.map((node) => node.id)]) {
    if (positions.has(id)) continue;
    const alone = horizontal && !nextBySource.has(id) && !bodyBySource.has(id);
    if (!alone && shared) {
      y = shared.bottom + gap;
      shared = null;
    }
    const end = placeChain(id, shared?.x ?? startX, y);
    if (alone) shared = { x: end.right + gap, bottom: Math.max(shared?.bottom ?? 0, end.bottom) };
    else y = end.bottom + gap;
  }

  const sides = handleSides(direction);
  const bodySides = { ...sides, targetPosition: horizontal ? Position.Top : Position.Left };
  return {
    nodes: nodes.map((node) => ({
      ...node,
      ...(inBody.has(node.id) ? bodySides : sides),
      position: positions.get(node.id) || node.position,
    })),
    edges,
  };
};
