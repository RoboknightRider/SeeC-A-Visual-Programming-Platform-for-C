/** Flows as data: project files, the clipboard, and which connections make valid C. */
import type { Connection, Edge, Node } from '@xyflow/react';
import { NODE_REGISTRY, nodeType } from '../Nodes';

export interface FlowSnapshot { nodes: Node[]; edges: Edge[] }

export const newId = () => Math.random().toString(36).slice(2, 11);

/**
 * A flow from outside (a project file, the clipboard): without the nodes SeeC doesn't know (any
 * more), and without connections to nothing. Null when it isn't a flow at all.
 */
export function readFlow(json: string): (FlowSnapshot & { leftOut: number }) | null {
  let data: any;
  try { data = JSON.parse(json); } catch { return null; }
  const saved: Node[] = data?.nodes;
  const isNode = (node: Node) => node?.id && Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y);
  if (!Array.isArray(saved) || !saved.every(isNode)) return null;

  const nodes = saved.filter(node => NODE_REGISTRY[nodeType(node) ?? '']);
  const ids = new Set(nodes.map(node => node.id));
  const savedEdges: Edge[] = Array.isArray(data.edges) ? data.edges : [];
  // Older projects could wire nodes into input fields; that feature is gone, so drop those edges.
  const edges = savedEdges.filter(edge => edge && ids.has(edge.source) && ids.has(edge.target) && !edge.targetHandle?.startsWith('field:'));
  return { nodes, edges, leftOut: saved.length - nodes.length };
}

export const projectJson = (flow: FlowSnapshot) =>
  JSON.stringify({ ...flow, viewport: { x: 0, y: 0, zoom: 1 } }, null, 2);

/** The selected nodes and the connections between them. */
export function selectionOf({ nodes, edges }: FlowSnapshot): FlowSnapshot {
  const selected = nodes.filter(node => node.selected);
  const ids = new Set(selected.map(node => node.id));
  return { nodes: selected, edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
}

/** A copy with ids of its own, selected, near the canvas's top left corner. */
export function duplicateFlow({ nodes, edges }: FlowSnapshot): FlowSnapshot {
  const ids = new Map(nodes.map(node => [node.id, newId()]));
  const left = Math.min(...nodes.map(node => node.position.x));
  const top = Math.min(...nodes.map(node => node.position.y));
  return {
    nodes: nodes.map(node => ({
      ...node,
      id: ids.get(node.id)!,
      selected: true,
      position: { x: node.position.x - left + 40, y: node.position.y - top + 40 },
    })),
    edges: edges.map(edge => ({ ...edge, id: `e-${newId()}`, source: ids.get(edge.source)!, target: ids.get(edge.target)! })),
  };
}

/** Only declarations are valid C at file scope, so a Global Scope chain accepts just these. */
const GLOBAL_SCOPE_TYPES = new Set(['variable', 'array', 'struct-var', 'comment']);

/** Walks incoming edges up to the start of a chain and returns that node's type. */
function chainRootType(nodeId: string, { nodes, edges }: FlowSnapshot): string | undefined {
  const seen = new Set<string>();
  let id = nodeId;
  while (!seen.has(id)) {
    seen.add(id);
    id = edges.find(edge => edge.target === id)?.source ?? id;
  }
  return nodeType(nodes.find(node => node.id === id));
}

export function canConnect(connection: Edge | Connection, flow: FlowSnapshot): boolean {
  const typeById = (id: string) => nodeType(flow.nodes.find(node => node.id === id));
  const source = typeById(connection.source);
  const target = typeById(connection.target);
  if (!source || !target) return false;

  const mustFollow = NODE_REGISTRY[target]?.strictPrev;
  if (mustFollow && connection.targetHandle === 'prev') return mustFollow.includes(source);
  return chainRootType(connection.source, flow) !== 'globals' || GLOBAL_SCOPE_TYPES.has(target);
}
