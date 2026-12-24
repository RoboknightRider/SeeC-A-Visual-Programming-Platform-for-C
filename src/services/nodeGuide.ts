/**
 * nodeGuide: "build this program in SeeC", worked out from C code, never written by an AI.
 *
 * SeeC's own parser turns the program into nodes and wires, so the steps can only name nodes, boxes
 * and handles that exist. The guide cards (scripts/build_guide_cards.ts) and the AI's answers
 * (buildNodeGuide) use the same code. A program with a feature SeeC has no node for (enums, files
 * ...: rag/node_gaps.json) gets no steps: the answer then teaches the concept with theory and code.
 */
import type { Edge, Node } from '@xyflow/react';
import gaps from '../../rag/node_gaps.json';
import { NODE_REGISTRY } from '../components/Nodes';
import { BASIC_TYPES, STANDARD_HEADERS } from '../components/NodeHelpers';
import { codeOnly, replaceLiterals, stripComments } from './cText';
import { generateCCode } from './codeGenerator';
import { parseCodeToNodes } from './codeParser';

const typeOf = (n: Node) => n.data.type as string;
const labelOf = (n: Node) => NODE_REGISTRY[typeOf(n)].label;
const fieldOf = (n: Node, key: string) => String((n.data as Record<string, unknown>)[key] ?? '').trim();
export const tick = (s: string) => (s.includes('`') ? s : `\`${s}\``);
/** The words printed beside a node's lower handles on the canvas (NodeHelpers.tsx). */
const handleName = (from: Node, handle: string | null | undefined) =>
  handle === 'body' || typeOf(from) === 'function-def' ? 'Body' : typeOf(from) === 'globals' ? 'Declarations' : 'Next';

interface Placed { node: Node; from?: Node; handle?: string }

/** Nodes in the order a learner builds them: those that stand alone first, then each chain. */
function buildOrder(nodes: Node[], edges: Edge[]): Placed[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const rank = ['include', 'define', 'struct', 'globals', 'function-def', 'main'];
  const roots = nodes.filter(n => !edges.some(e => e.target === n.id))
    .sort((a, b) => rank.indexOf(typeOf(a)) - rank.indexOf(typeOf(b)));
  const order: Placed[] = [];
  const visit = (node: Node, from?: Node, handle?: string) => {
    order.push({ node, from, handle });
    const out = edges.filter(e => e.source === node.id);
    for (const h of ['body', 'next'])
      for (const e of out.filter(x => (x.sourceHandle || 'next') === h)) visit(byId.get(e.target)!, node, handleName(node, h));
  };
  roots.forEach(root => visit(root));
  return order;
}

function fieldText(node: Node, problems: string[]): string {
  const item = NODE_REGISTRY[typeOf(node)];
  const parts: string[] = [];
  for (const f of item.fields ?? []) {
    const value = fieldOf(node, f.key);
    if (!value) {
      if (typeOf(node) === 'case') parts.push(`leave ${f.label} empty (this makes it the default case)`);
      continue;
    }
    const allowed = f.type === 'type-selector' ? BASIC_TYPES : f.type === 'header-selector' ? STANDARD_HEADERS : f.type === 'select' ? f.options : undefined;
    if (allowed && !allowed.includes(value)) problems.push(`${item.label}.${f.label} has no option "${value}"`);
    if (value.includes('\n')) problems.push(`${item.label}.${f.label} holds a whole block of code`);
    parts.push(`${allowed ? 'choose' : 'set'} ${f.label}${allowed ? ':' : ' to'} ${tick(value)}`);
  }
  return parts.join(', ');
}

export interface NodeSteps {
  /** "Printf × 2", in building order. */
  needed: string[];
  /** One line per node: its boxes and its wire. */
  steps: string[];
  /** Choices the learner couldn't make, and nodes no wire reaches. */
  problems: string[];
}

export function describeNodes(nodes: Node[], edges: Edge[]): NodeSteps {
  const problems: string[] = [];
  const order = buildOrder(nodes, edges);
  if (order.length !== nodes.length) problems.push('some nodes are not reachable');
  const number = new Map(order.map((o, i) => [o.node.id, i + 1]));
  const counts = new Map<string, number>();
  order.forEach(o => counts.set(labelOf(o.node), (counts.get(labelOf(o.node)) ?? 0) + 1));
  const steps = order.map(({ node, from, handle }) => {
    const fields = fieldText(node, problems);
    const wire = from ? `Wire the **${handle}** handle of ${labelOf(from)} (step ${number.get(from.id)}) to its **Prev** handle.`
      : typeOf(node) === 'main' ? 'It starts the program, so it has no Prev handle.'
      : typeOf(node) === 'include' || typeOf(node) === 'define' ? 'It stands alone: no wire needed.'
      : 'It stands alone; its own chain starts from its lower handle.';
    return `${number.get(node.id)}. **${labelOf(node)}**: ${fields ? `${fields}. ` : ''}${wire}`;
  });
  return { needed: [...counts].map(([l, n]) => (n > 1 ? `${l} × ${n}` : l)), steps, problems };
}

// ---------------------------------------------------------------------------
// For an AI answer
// ---------------------------------------------------------------------------
export interface NodeGuide {
  /** C features in the question or the program that SeeC has no node for. Then there are no steps. */
  missing: string[];
  needed: string[];
  steps: string[];
  /** Whether the answer has a whole program, to try in the Code panel. */
  program: boolean;
}

const GAPS = gaps.features.map(f => ({ name: f.name, question: new RegExp(f.question, 'i'), code: new RegExp(f.code) }));

/** The last whole C program in an answer (a corrected version comes last). */
function programIn(answer: string): string | null {
  const blocks = [...answer.matchAll(/```[ \t]*c?[ \t]*\r?\n([\s\S]*?)```/gi)].map(m => m[1]);
  return blocks.filter(b => /\bint\s+main\s*\(/.test(codeOnly(b))).pop() ?? null;
}

/** Items of a `{...}` list, counting only the commas of its outer level. */
function countItems(list: string): number {
  let depth = 0, items = 1;
  for (const ch of replaceLiterals(list, '0')) {
    if ('({['.includes(ch)) depth++;
    else if (')}]'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) items++;
  }
  return items - (/,\s*$/.test(list) ? 1 : 0);
}

/** The program as the Array node writes it (a size in the brackets), without comments or prototypes. */
function forNodes(program: string): string {
  return stripComments(program)
    .replace(/(\w+)\s*\[\s*\]\s*=\s*\{([^{};]*)\}/g, (_, name: string, list: string) => `${name}[${countItems(list)}] = {${list}}`)
    .replace(/(\w+)\s*\[\s*\]\s*=\s*"((?:\\.|[^"\\\n])*)"/g, (_, name: string, text: string) => `${name}[${text.replace(/\\./g, 'x').length + 1}] = "${text}"`)
    .replace(/^[ \t]*(?:\w+[ \t*]+)+\w+[ \t]*\([^(){};=]*\)[ \t]*;[ \t]*$/gm, line => (/^\s*(?:return|else)\b/.test(line) ? line : ''));
}

/** The program's tokens, in any order: what must survive the trip through nodes. */
const tokens = (code: string) => (stripComments(code)
  .replace(/^[ \t]*#\s*include[^\n]*/gm, '').replace(/\bmain\s*\(\s*void\s*\)/, 'main()').replace(/\breturn\s+0\s*;/g, '')
  .match(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\w+|[^\s\w{}]/g) ?? []).sort().join(' ');

/** Declarations whose type isn't in the Variable node's list (`unsigned int x`) go in a Literal node. */
function useLiteralForOtherTypes(node: Node): Node {
  if (typeOf(node) !== 'variable' || BASIC_TYPES.includes(fieldOf(node, 'varType'))) return node;
  const value = fieldOf(node, 'value');
  return { ...node, type: 'literal', data: { label: NODE_REGISTRY.literal.label, type: 'literal', value: `${fieldOf(node, 'varType')} ${fieldOf(node, 'varName')}${value ? ` = ${value}` : ''}` } };
}

/**
 * An answer without its sentences about wiring nodes. The small offline model often gets those wrong,
 * and SeeC's exact steps are shown under the answer.
 */
export function withoutWiring(answer: string): string {
  const isWiring = (s: string) => /\b(?:connect|wir(?:e|ing)|drag|attach|link)|\bhandles?\b/i.test(s)
    && /\b(?:Prev|Next|Body)\b|\bnodes?\b|\bhandles?\b/.test(s);
  return answer.split(/(```[\s\S]*?(?:```|$))/).map((part, i) => (i % 2 ? part : part.split('\n').flatMap(line => {
    if (!isWiring(line)) return [line];
    const kept = line.split(/(?<=[.!?:])\s+(?=[A-Z`*])/).filter(s => !isWiring(s)).join(' ');
    return /[a-z]{3}/i.test(kept.replace(/\*\*[^*]*\*\*/g, '')) ? [kept] : [];
  }).join('\n'))).join('')
    // A "Step-by-Step" heading whose steps are all gone.
    .replace(/^#{0,6}[ *]*step.by.step[^\n]*\n+(?=#|```|$(?![\s\S]))/gim, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** A program as SeeC nodes and wires, or null when they wouldn't reproduce it exactly. */
function programAsNodes(program: string): { nodes: Node[]; edges: Edge[] } | null {
  try {
    const source = forNodes(program);
    const { nodes, edges } = parseCodeToNodes(source);
    if (tokens(generateCCode(nodes, edges)) !== tokens(source)) return null;
    return { nodes: nodes.map(useLiteralForOtherTypes), edges };
  } catch {
    return null; // the parser couldn't read it: the answer stands on its own
  }
}

/**
 * The nodes for "Build on canvas" under an answer: the same ones its steps describe. Null when the
 * answer has no whole program, or one that needs a feature SeeC has no node for.
 */
export function canvasFor(answer: string): { nodes: Node[]; edges: Edge[] } | null {
  const program = programIn(answer);
  if (!program) return null;
  const bare = codeOnly(program);
  if (GAPS.some(g => g.code.test(bare))) return null;
  const flow = programAsNodes(program);
  return flow && !describeNodes(flow.nodes, flow.edges).problems.length ? flow : null;
}

/**
 * How to build an answer's program with SeeC's nodes, or which feature has no node.
 * Null when there is nothing to add: no program, the learner's own program unchanged, or one the
 * nodes wouldn't reproduce exactly (then no steps is better than wrong steps).
 */
export function buildNodeGuide(question: string, answer: string, ownCode = ''): NodeGuide | null {
  const program = programIn(answer);
  const bare = program ? codeOnly(program) : '';
  const missing = GAPS.filter(g => g.question.test(question) || (bare && g.code.test(bare))).map(g => g.name);
  if (missing.length) return { missing, needed: [], steps: [], program: Boolean(program) };
  if (!program || tokens(program) === tokens(ownCode)) return null;
  const flow = programAsNodes(program);
  if (!flow) return null;
  const { needed, steps, problems } = describeNodes(flow.nodes, flow.edges);
  return problems.length ? null : { missing: [], needed, steps, program: true };
}
