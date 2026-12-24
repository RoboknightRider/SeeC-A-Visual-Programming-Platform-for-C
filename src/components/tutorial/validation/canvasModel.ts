/** Reading the canvas: nodes, their fields and connections, and their names in messages. */
import type { Node } from '@xyflow/react';
import type { StepConnection } from '../../../services/tutorApi';
import type { FlowSnapshot } from '../../canvas/flowData';
import { NODE_REGISTRY, nodeType as typeOf } from '../../Nodes';

export { typeOf };
export const nodeLabel = (type: string) => NODE_REGISTRY[type]?.label ?? type;
export const hasField = (type: string | undefined, key: string) => Boolean(type && NODE_REGISTRY[type]?.fields?.some(f => f.key === key));
export const fieldValue = (node: Node, key: string) => String((node.data as Record<string, unknown>)[key] ?? '');
export const nodesOfType = (flow: FlowSnapshot, type: string) => flow.nodes.filter(n => typeOf(n) === type);

/** How many of each type there are. */
export function countTypes(types: Iterable<string | null | undefined>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const type of types) if (type) counts.set(type, (counts.get(type) ?? 0) + 1);
  return counts;
}

/**
 * Node types the code generator emits on their own (codeGenerator.ts): Main, the preprocessor
 * lines, Global Scope and function definitions. Everything else only becomes code when it is
 * connected, directly or through other nodes, below one of these.
 */
const ROOT_TYPES = new Set(['main', 'include', 'define', 'globals', 'function-def', 'struct']);

/** Ids of the nodes that are part of the program: the roots and everything reachable from them. */
export function programNodeIds(flow: FlowSnapshot): Set<string> {
  const out = new Map<string, string[]>();
  for (const e of flow.edges) out.set(e.source, (out.get(e.source) ?? []).concat(e.target));
  const reached = new Set<string>();
  const queue = flow.nodes.filter(n => ROOT_TYPES.has(typeOf(n) ?? '')).map(n => n.id);
  while (queue.length) {
    const id = queue.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    queue.push(...(out.get(id) ?? []));
  }
  return reached;
}

/** A connection between two node types; `inProgram` false = both hang loose, not below Main (or another root). */
export interface CanvasLink extends StepConnection { inProgram: boolean }

export function linksOf(flow: FlowSnapshot): CanvasLink[] {
  const types = new Map(flow.nodes.map(n => [n.id, typeOf(n)]));
  const inProgram = programNodeIds(flow);
  return flow.edges.flatMap(e => {
    const fromNodeType = types.get(e.source), toNodeType = types.get(e.target);
    return fromNodeType && toNodeType ? [{
      fromNodeType, fromHandle: e.sourceHandle ?? 'next', toNodeType, toHandle: e.targetHandle ?? 'prev',
      inProgram: inProgram.has(e.source),
    }] : [];
  });
}

export const sameLink = (a: StepConnection, b: StepConnection) => a.fromNodeType === b.fromNodeType
  && a.fromHandle === b.fromHandle && a.toNodeType === b.toNodeType && a.toHandle === b.toHandle;
export const countLinks = (links: StepConnection[], link: StepConnection) => links.filter(l => sameLink(link, l)).length;

// ---------------------------------------------------------------------------
// Words for messages
// ---------------------------------------------------------------------------
/** "a, b and c" */
export const listNames = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);

/** "Define Func (myFunc)": the node's type, plus its name when it has one. */
export function describeNode(node: Node): string {
  const type = typeOf(node) ?? 'node';
  const data = node.data as Record<string, unknown>;
  const name = ['varName', 'macroName'].map(k => data[k]).find(v => typeof v === 'string' && v.trim());
  return name ? `${nodeLabel(type)} (${String(name).trim()})` : nodeLabel(type);
}

/** A value in a message: quoted, unless it's a C string that already has its own quotes. */
export const quoteValue = (value: string) => (/^".*"$/.test(value.trim()) ? value.trim() : `"${value}"`);

export const fieldLabel = (type: string | undefined, key: string) =>
  NODE_REGISTRY[type ?? '']?.fields?.find(f => f.key === key)?.label ?? key;
export const handleLabel = (type: string, handle: string) =>
  handle === 'next' ? (type === 'function-def' ? 'Body' : type === 'globals' ? 'Declarations' : 'Next')
    : handle === 'body' ? 'Body' : handle === 'prev' ? 'Prev' : handle;

/** Plain-text canvas summary for the tutor, e.g. "printf (Format String = \"Hi\")" + connections. */
export function summariseCanvas(flow: FlowSnapshot): string {
  if (!flow.nodes.length) return 'The canvas is empty.';
  const byId = new Map(flow.nodes.map(n => [n.id, n]));
  const nodeLines = flow.nodes.slice(0, 30).map(n => {
    const type = typeOf(n) ?? 'unknown';
    const fields = (NODE_REGISTRY[type]?.fields ?? [])
      .map(f => `${f.label ?? f.key} = ${JSON.stringify(fieldValue(n, f.key))}`).join(', ');
    return `- ${nodeLabel(type)}${fields ? ` (${fields})` : ''}`;
  });
  const edgeLines = flow.edges.slice(0, 40).map(e =>
    `- ${nodeLabel(typeOf(byId.get(e.source)) ?? '?')}.${e.sourceHandle ?? 'next'} -> ${nodeLabel(typeOf(byId.get(e.target)) ?? '?')}.${e.targetHandle ?? 'prev'}`);
  return [`Nodes (${flow.nodes.length}):`, ...nodeLines, `Connections (${flow.edges.length}):`, ...(edgeLines.length ? edgeLines : ['- none'])]
    .join('\n').slice(0, 2800);
}
