/**
 * export_registry.ts: builds rag/node_registry.json from the live NODE_REGISTRY.
 *
 * Nodes.tsx is the single source of truth. Instead of regex-parsing the TSX file
 * (which breaks as soon as someone reformats it), this script imports the real
 * registry with tsx and derives everything structural from it:
 *
 *   type, label, category, fields   -> straight from NODE_REGISTRY
 *   handles                         -> from hidePrevHandle / hideNextHandle / body / strictPrev
 *   cCodeTemplate.template          -> by calling the node's own toCode() with {{field}} placeholders
 *   cCodeTemplate.exampleOutput     -> toCode() with defaultData
 *   cCodeTemplate.completeProgram   -> generateCCode() on a tiny main + node graph
 *   requiredHeaders                 -> detected from the generated code
 *
 * Teaching content that Nodes.tsx cannot express (descriptions, W3Schools links,
 * level order, hand-written tutorial steps) comes from rag/node_tutorials.json.
 * Any node without an entry there still becomes a level: its description,
 * reference URL and tutorial steps are generated, and the script warns about it.
 *
 * Usage:
 *   npx tsx scripts/export_registry.ts            # write rag/node_registry.json
 *   npx tsx scripts/export_registry.ts --check    # exit 1 if the JSON is out of date (CI)
 *   npx tsx scripts/export_registry.ts --strict   # treat warnings as errors
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Edge, Node } from '@xyflow/react';
import { NODE_REGISTRY, NODE_CATEGORY_ORDER, type NodeRegistryItem, type NodeContext } from '../src/components/Nodes';
import { BASIC_TYPES, STANDARD_HEADERS } from '../src/components/NodeHelpers';
import { generateCCode } from '../src/services/codeGenerator';
import { parseCodeToNodes } from '../src/services/codeParser';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argValue = (flag: string, fallback: string) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? resolve(args[i + 1]) : fallback;
};
const OUT_PATH = argValue('--out', join(ROOT, 'rag', 'node_registry.json'));
const TUTORIALS_PATH = argValue('--tutorials', join(ROOT, 'rag', 'node_tutorials.json'));
const CHECK = args.includes('--check');
const STRICT = args.includes('--strict');

const warnings: string[] = [];
const errors: string[] = [];
const warn = (msg: string) => warnings.push(msg);
const fail = (msg: string) => errors.push(msg);

// ---------------------------------------------------------------------------
// Overlay (teaching content) types
// ---------------------------------------------------------------------------
interface TutorialStep {
  stepId?: string;
  stepType: 'drag' | 'configure' | 'connect' | 'execute';
  instructionText: string;
  /** drag and connect: why this node or connection is needed, shown above the instruction. */
  why?: string;
  targetSelector: string;
  hint?: string;
  /** configure: the node type whose fields the step edits (Switch and Case both have `condition`). */
  nodeType?: string;
  fieldKey?: string;
  expectedValue?: string;
  /** configure: several fields of the same node, each with its own regex (all must match). */
  expectedFields?: Record<string, string>;
  connection?: { fromNodeType: string; fromHandle: string; toNodeType: string; toHandle: string };
  /** connect: every connection the step needs (all must exist); includes `connection`. */
  connections?: { fromNodeType: string; fromHandle: string; toNodeType: string; toHandle: string }[];
  /** execute: the output shown to the learner as "Expected output". */
  expectedOutput?: string;
  xpReward?: number;
}
interface W3Ref { url: string; topic: string; contentSelector?: string; additionalUrls?: string[] }
interface FieldExtra { required?: boolean; validationPattern?: string; helpText?: string }
interface NodeTutorial {
  id?: string;
  displayName?: string;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  prerequisites?: string[]; // SeeC node types
  description?: string;
  /** One sentence: what the node is, shown on the guide card before a step about it. Default: the description's first sentence. */
  summary?: string;
  learningObjectives?: string[];
  w3schoolsReference?: W3Ref;
  fields?: Record<string, FieldExtra>;
  completeProgram?: string;
  starterCode?: string;
  tutorialSteps?: TutorialStep[];
  commonMistakes?: string[];
  /** Markdown shown at the top of the level's Theory, before the W3Schools text (SeeC-specific notes). */
  theoryNote?: string;
  /** Taught inside another node's level (Case in the Switch level): it gets no level of its own,
   *  but keeps its entry (description, handles, docs for the tutor). */
  taughtIn?: string;
  /** A lesson that practises nodes already taught instead of introducing one (Array Input: For + Scanf).
   *  Names the node type it is mainly about; the entry's key is the lesson's own name. */
  lessonOn?: string;
}
/** levelStages: the levels in teaching order, grouped into the stages the level list shows. */
interface TutorialFile { levelStages?: { title: string; levels: string[] }[]; nodes?: Record<string, NodeTutorial> }

const tutorials: TutorialFile = existsSync(TUTORIALS_PATH)
  ? JSON.parse(readFileSync(TUTORIALS_PATH, 'utf8'))
  : (warn(`${relative(ROOT, TUTORIALS_PATH)} not found; every node gets auto-generated content`), {});
const overlay = tutorials.nodes ?? {};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const BODY = '__SEEC_BODY__';
const nodeIdFor = (type: string) => overlay[type]?.id ?? `${type.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_node`;
const asNode = (id: string, type: string, data: Record<string, unknown>): Node =>
  ({ id, type: 'base', position: { x: 0, y: 0 }, data: { ...data, type, label: type } }) as Node;
const edge = (source: string, target: string, sourceHandle = 'next'): Edge =>
  ({ id: `${source}-${sourceHandle}-${target}`, source, target, sourceHandle, targetHandle: 'prev' }) as Edge;

// Node types whose children hang off a handle other than the body/next the node itself declares.
// switch -> case is wired from switch's Body handle (see the switch toCode).
const PARENT_HANDLE: Record<string, string> = { switch: 'body' };

/** Which outgoing handle the node's own toCode() reads its nested statements from. */
const bodyHandleOf = (item: NodeRegistryItem): 'body' | 'next' | null =>
  item.body ? 'body' : item.parserBodyHandle === 'next' && !item.hideNextHandle && item.type !== 'main' ? 'next' : null;

/** Runs a node's toCode in isolation. Nested statements render as `{{body}}`. */
function renderToCode(item: NodeRegistryItem, data: Record<string, unknown>, withBody: boolean): string {
  const node = asNode('n', item.type, data);
  const handle = bodyHandleOf(item);
  const edges = withBody && handle ? [edge('n', '__child__', handle)] : [];
  const ctx: NodeContext = {
    node,
    nodes: [node],
    edges,
    visited: new Set(),
    indentLevel: 0,
    traverse: (_id, level) => `${'    '.repeat(level)}${BODY}\n`,
    getFieldValue: (key) => String((data as Record<string, unknown>)[key] ?? ''),
  };
  return item.toCode(ctx);
}

/** Generates code through codeGenerator.ts for nodes whose toCode is empty (main, globals). */
function renderViaGenerator(item: NodeRegistryItem): string {
  const nodes = [asNode('n', item.type, { ...item.defaultData })];
  const edges: Edge[] = [];
  const child = asNode('c', 'literal', { value: BODY });
  nodes.push(child);
  edges.push(edge('n', 'c', bodyHandleOf(item) === 'body' ? 'body' : 'next'));
  let baseline = '';
  if (item.type !== 'main') {
    nodes.push(asNode('m', 'main', {}));
    baseline = generateCCode([asNode('m', 'main', {})], []);
  }
  let code = generateCCode(nodes, edges);
  if (baseline && code.endsWith(baseline)) code = code.slice(0, -baseline.length).trimEnd() + '\n';
  return code;
}

/** Prefixes each non-empty line with {{indent}} so templates show where indentation applies. */
function indentTemplate(code: string): string {
  return code
    .replace(new RegExp(`^ *${BODY};?$`, 'gm'), '{{body}}')
    .split('\n')
    .map(line => (line.trim() && line !== '{{body}}' ? `{{indent}}${line}` : line))
    .join('\n');
}

/**
 * If `variant` is `template` with every `{{key}}` swapped for one fixed string, the field
 * just falls back to a default when left empty; return that default. Otherwise the empty
 * field changes the code's shape (e.g. printf without arguments) and we return null.
 */
function fallbackValue(template: string, variant: string, key: string): string | null {
  const ph = `{{${key}}}`;
  const count = template.split(ph).length - 1;
  if (!count) return null;
  const len = (variant.length - template.length + count * ph.length) / count;
  if (!Number.isInteger(len) || len < 0) return null;
  const start = template.indexOf(ph);
  const value = variant.slice(start, start + len);
  return !value.includes('\n') && template.replaceAll(ph, value) === variant ? value : null;
}

function detectHeaders(code: string): string[] {
  const rules: [RegExp, string][] = [
    [/\b(printf|scanf|puts|getchar|putchar|fgets|fopen|fprintf)\s*\(/, 'stdio.h'],
    [/\b(malloc|calloc|realloc|free|exit|atoi|rand)\s*\(/, 'stdlib.h'],
    [/\b(strlen|strcpy|strcat|strcmp|memcpy|memset)\s*\(/, 'string.h'],
    [/\b(sqrt|pow|ceil|floor|fabs|sin|cos)\s*\(/, 'math.h'],
    [/\bbool\b/, 'stdbool.h'],
  ];
  return rules.filter(([re]) => re.test(code)).map(([, h]) => h);
}

const placeholderData = (item: NodeRegistryItem) => {
  const data: Record<string, unknown> = { ...item.defaultData };
  for (const f of item.fields ?? []) data[f.key] = `{{${f.key}}}`;
  return data;
};

// ---------------------------------------------------------------------------
// Per-node derivation
// ---------------------------------------------------------------------------
function deriveCode(item: NodeRegistryItem) {
  const viaToCode = renderToCode(item, placeholderData(item), true);
  const usesGenerator = viaToCode.trim() === '';
  const template = usesGenerator ? indentTemplate(renderViaGenerator(item)).replace(/\{\{indent\}\}/g, '') : indentTemplate(viaToCode);

  const variants: { when: string; template: string }[] = [];
  const fallbacks: Record<string, string> = {};
  if (!usesGenerator) {
    for (const f of item.fields ?? []) {
      const variant = indentTemplate(renderToCode(item, { ...placeholderData(item), [f.key]: '' }, true));
      if (variant === template) continue;
      const fallback = fallbackValue(template, variant, f.key);
      if (fallback !== null && fallback !== '') fallbacks[f.key] = fallback;
      else if (fallback === null && !variants.some(v => v.template === variant)) {
        variants.push({ when: `${f.key} is empty`, template: variant });
      }
    }
  }

  const exampleOutput = usesGenerator
    ? renderViaGenerator(item).replace(new RegExp(`^ *${BODY};?\\n`, 'gm'), '')
    : renderToCode(item, { ...item.defaultData }, false);

  return { template, variants, fallbacks, exampleOutput, usesGenerator };
}

// What to nest inside a block node's body in the example program (default: a printf).
const EXAMPLE_CHILD: Record<string, string> = { globals: 'variable', switch: 'case' };

/** A small graph run through the real generator, so the example is exactly what SeeC emits. */
function completeProgram(item: NodeRegistryItem): string {
  const build = (headers: string[]) => {
    const nodes: Node[] = headers.map((h, i) => asNode(`inc${i}`, 'include', { value: h }));
    const edges: Edge[] = [];
    if (item.type !== 'main') nodes.push(asNode('m', 'main', {}));
    nodes.push(asNode('n', item.type, { ...item.defaultData }));

    if (!item.hidePrevHandle && item.type !== 'main') {
      const parentType = item.strictPrev?.[0];
      if (parentType && NODE_REGISTRY[parentType]) {
        nodes.push(asNode('p', parentType, { ...NODE_REGISTRY[parentType].defaultData }));
        edges.push(edge('m', 'p'), edge('p', 'n', PARENT_HANDLE[parentType] ?? 'next'));
      } else {
        edges.push(edge('m', 'n'));
      }
    }

    // Chain roots (no Prev, has Next: main, globals, function-def) start a block on Next.
    const blockHandle = bodyHandleOf(item) ?? (item.hidePrevHandle && !item.hideNextHandle ? 'next' : null);
    const childType = EXAMPLE_CHILD[item.type] ?? 'printf';
    if (blockHandle && NODE_REGISTRY[childType]) {
      nodes.push(asNode('c', childType, { ...NODE_REGISTRY[childType].defaultData }));
      edges.push(edge('n', 'c', blockHandle));
    }
    return generateCCode(nodes, edges);
  };
  // Second pass adds the #includes the generated code turned out to need.
  return build(detectHeaders(build([])));
}

/**
 * The canvas a tutorial level starts from, as C code the frontend imports with the code parser.
 * Default: stdio.h + an empty main, plus the parent a strictPrev node must follow (else needs an if).
 * The Main level itself starts from an empty canvas.
 */
function starterCode(item: NodeRegistryItem): string {
  if (item.type === 'main') return '';
  const nodes: Node[] = [asNode('inc', 'include', { value: 'stdio.h' }), asNode('m', 'main', {})];
  const edges: Edge[] = [];
  const parentType = item.hidePrevHandle ? undefined : item.strictPrev?.[0];
  if (parentType && NODE_REGISTRY[parentType]) {
    nodes.push(asNode('p', parentType, { ...NODE_REGISTRY[parentType].defaultData }));
    edges.push(edge('m', 'p'));
  }
  // The generator appends `return 0;` to main; leave it out so it doesn't become a Return node.
  return generateCCode(nodes, edges).replace(/^ {4}return 0;\n/m, '');
}

function deriveHandles(item: NodeRegistryItem) {
  const inputs: Record<string, unknown>[] = [];
  const outputs: Record<string, unknown>[] = [];
  if (!item.hidePrevHandle) {
    inputs.push({
      id: 'prev', label: 'Prev', dataType: 'flow', allowedTypes: ['flow'], position: 'top',
      ...(item.strictPrev ? { allowedPeers: item.strictPrev, description: `Must follow: ${item.strictPrev.join(' or ')}.` } : {}),
    });
  }
  if (!item.hideNextHandle) {
    // Label mirrors NodeWrapper in NodeHelpers.tsx.
    const label = item.type === 'function-def' ? 'Body' : item.type === 'globals' ? 'Declarations' : 'Next';
    const description = item.parserBodyHandle === 'next' && item.type !== 'main'
      ? 'The first statement of this block; following statements chain from it.'
      : item.type === 'main' ? 'The first statement inside main.' : 'The statement that runs after this one.';
    outputs.push({ id: 'next', label, dataType: 'flow', allowedTypes: ['flow'], position: 'bottom', maxConnections: 1, description });
  }
  if (item.body) {
    outputs.push({
      id: 'body', label: 'Body', dataType: 'flow', allowedTypes: ['flow'], position: 'right', maxConnections: 1,
      description: 'The first statement nested inside this block.',
    });
  }
  return { inputs, outputs };
}

function deriveFields(item: NodeRegistryItem, extras: Record<string, FieldExtra> = {}, fallbacks: Record<string, string> = {}) {
  const keys = new Set((item.fields ?? []).map(f => f.key));
  for (const key of Object.keys(extras)) {
    if (!keys.has(key)) fail(`node_tutorials.json: ${item.type}.fields.${key} is not a field of ${item.type} in Nodes.tsx`);
  }
  return (item.fields ?? []).map(f => {
    const def = (item.defaultData as Record<string, unknown>)[f.key];
    const extra = extras[f.key] ?? {};
    const out: Record<string, unknown> = {
      key: f.key,
      label: f.label ?? f.key,
      inputType: f.type === 'select' ? 'dropdown' : f.type,
    };
    if (def !== undefined) out.defaultValue = def;
    if (fallbacks[f.key] !== undefined) out.fallbackWhenEmpty = fallbacks[f.key];
    if (f.placeholder !== undefined) out.placeholder = f.placeholder;
    if (f.type === 'select' && f.options) out.options = f.options;
    if (f.type === 'type-selector') out.options = [...BASIC_TYPES];
    if (f.type === 'header-selector') out.options = [...STANDARD_HEADERS];
    out.required = extra.required ?? false;
    if (extra.validationPattern) out.validationPattern = extra.validationPattern;
    if (extra.helpText) out.helpText = extra.helpText;
    return out;
  });
}

const FALLBACK_REFERENCE: Record<string, string> = {
  Structure: 'c_syntax', Data: 'c_variables', Control: 'c_conditions', 'I/O': 'c_output', Memory: 'c_memory_management',
};

const selectorFor = {
  palette: (type: string) => `[data-tutorial="palette-item-${type}"]`,
  field: (key: string) => `.react-flow__node[data-id="{{nodeId}}"] [data-field="${key}"]`,
  handle: (id: string) => `.react-flow__node[data-id="{{nodeId}}"] .react-flow__handle[data-handleid="${id}"]`,
  run: '[data-tutorial="run-button"]',
};

function autoSteps(item: NodeRegistryItem, fields: Record<string, unknown>[]): TutorialStep[] {
  const steps: TutorialStep[] = [{
    stepId: `${item.type}_drag`, stepType: 'drag',
    instructionText: `Drag ${/^[AEIOU]/.test(item.label) ? 'an' : 'a'} ${item.label} node from the ${item.category} section of the palette onto the canvas.`,
    why: `This level is about the ${item.label} node, so the first thing to do is put one on the canvas.`,
    targetSelector: selectorFor.palette(item.type), xpReward: 10,
  }];
  if (!item.hidePrevHandle && item.type !== 'main') {
    const parent = item.strictPrev?.[0] ?? 'main';
    const parentHandle = PARENT_HANDLE[parent] ?? 'next';
    const parentLabel = NODE_REGISTRY[parent]?.label ?? parent;
    steps.push({
      stepId: `${item.type}_connect`, stepType: 'connect',
      instructionText: `Connect the ${parentLabel} node's ${parentHandle === 'body' ? 'Body' : 'Next'} handle to the ${item.label} node's Prev handle.`,
      why: `A node only becomes part of the program when it's connected into the chain, here below the ${parentLabel} node.`,
      targetSelector: selectorFor.handle('prev'),
      connection: { fromNodeType: parent, fromHandle: parentHandle, toNodeType: item.type, toHandle: 'prev' },
      xpReward: 10,
    });
  }
  for (const f of fields) {
    const example = String(f.placeholder || f.defaultValue || '').trim();
    steps.push({
      stepId: `${item.type}_configure_${f.key}`, stepType: 'configure', nodeType: item.type,
      instructionText: example ? `Fill in ${f.label} — for example ${example}.` : `Fill in ${f.label}.`,
      targetSelector: selectorFor.field(String(f.key)),
      fieldKey: String(f.key),
      ...(f.validationPattern ? { expectedValue: String(f.validationPattern) } : {}),
      ...(f.helpText ? { hint: String(f.helpText) } : {}),
      xpReward: 5,
    });
  }
  if (item.body) {
    steps.push({
      stepId: `${item.type}_drag_printf`, stepType: 'drag',
      instructionText: 'Drag a Printf node from the I/O section onto the canvas.',
      why: `The ${item.label} needs something to run, so you can see it working: here, a printf.`,
      targetSelector: selectorFor.palette('printf'),
      xpReward: 10,
    });
    steps.push({
      stepId: `${item.type}_connect_body`, stepType: 'connect',
      instructionText: `Connect the ${item.label} node's Body handle (on its right side) to the Printf's Prev handle, so it runs inside the block.`,
      why: `Only what's on the Body handle runs inside the ${item.label}. On the Next handle, the Printf would simply run after it.`,
      targetSelector: selectorFor.handle('body'),
      connection: { fromNodeType: item.type, fromHandle: 'body', toNodeType: 'printf', toHandle: 'prev' },
      xpReward: 10,
    });
  }
  steps.push({
    stepId: `${item.type}_execute`, stepType: 'execute',
    instructionText: 'Press Run and check the Generated Code panel and the terminal output.',
    targetSelector: selectorFor.run, xpReward: 20,
  });
  return steps;
}

/** Curated steps reference fields/handles by name; catch typos and renames in Nodes.tsx. */
function checkSteps(item: NodeRegistryItem, steps: TutorialStep[], starter: string) {
  const fieldKeys = new Set((item.fields ?? []).map(f => f.key));
  // Node types on the canvas so far: the starter code's, plus one per earlier drag step. A step
  // may only use those, so "Connect X to Printf" never comes before a step that adds the Printf.
  const onCanvas = new Set(parseCodeToNodes(starter).nodes.map(n => (n.data as { type?: string }).type ?? ''));
  const handlesOf = (type: string) => {
    const it = NODE_REGISTRY[type];
    if (!it) return null;
    const h = deriveHandles(it);
    return { in: new Set(h.inputs.map(x => x.id)), out: new Set(h.outputs.map(x => x.id)) };
  };
  steps.forEach((s, i) => {
    const where = `node_tutorials.json: ${item.type}.tutorialSteps[${i}]`;
    // configure steps may target another node (e.g. the Printf inside a For lesson), so only
    // check fields that exist on *some* registry node.
    if (s.fieldKey && !fieldKeys.has(s.fieldKey)
      && !Object.values(NODE_REGISTRY).some(n => n.fields?.some(f => f.key === s.fieldKey))) {
      fail(`${where}: fieldKey '${s.fieldKey}' does not exist on any node`);
    }
    for (const [key, pattern] of Object.entries(s.expectedFields ?? {})) {
      if (!Object.values(NODE_REGISTRY).some(n => n.fields?.some(f => f.key === key))) {
        fail(`${where}: expectedFields key '${key}' does not exist on any node`);
      }
      try { new RegExp(pattern); } catch { fail(`${where}: expectedFields.${key} is not a valid regex`); }
    }
    if (s.expectedFields && s.stepType !== 'configure') fail(`${where}: expectedFields is only for configure steps`);
    if (s.connections && s.stepType !== 'connect') fail(`${where}: connections is only for connect steps`);
    // The learner is told why before what: every drag and connect step explains its node or link.
    if ((s.stepType === 'drag' || s.stepType === 'connect') && !s.why?.trim()) fail(`${where}: ${s.stepType} steps need a 'why' (why this node or connection is needed)`);
    // On a configure step, `why` explains what the values mean (shown as "How it works").
    if (s.why !== undefined && s.stepType === 'execute') fail(`${where}: 'why' is for drag, connect and configure steps`);
    if (s.expectedOutput !== undefined && s.stepType !== 'execute') fail(`${where}: expectedOutput is only for execute steps`);
    if (s.stepType === 'execute' && !s.expectedOutput) fail(`${where}: execute steps need an expectedOutput to show the learner`);
    if (s.connections && s.connection && !s.connections.some(c => JSON.stringify(c) === JSON.stringify(s.connection))) {
      fail(`${where}: connections must include the step's connection`);
    }
    for (const c of [...(s.connection ? [s.connection] : []), ...(s.connections ?? [])]) {
      const from = handlesOf(c.fromNodeType);
      const to = handlesOf(c.toNodeType);
      if (!from) fail(`${where}: unknown node type '${c.fromNodeType}'`);
      else if (!from.out.has(c.fromHandle)) fail(`${where}: ${c.fromNodeType} has no output handle '${c.fromHandle}'`);
      if (!to) fail(`${where}: unknown node type '${c.toNodeType}'`);
      else if (!to.in.has(c.toHandle)) fail(`${where}: ${c.toNodeType} has no input handle '${c.toHandle}'`);
      for (const type of [c.fromNodeType, c.toNodeType]) {
        if (!onCanvas.has(type)) fail(`${where}: connects a ${type} node, but neither the starter code nor an earlier drag step puts one on the canvas`);
      }
    }
    if (s.stepType === 'configure') {
      const keys = s.expectedFields ? Object.keys(s.expectedFields) : s.fieldKey ? [s.fieldKey] : [];
      const target = s.nodeType ? NODE_REGISTRY[s.nodeType] : undefined;
      if (!s.nodeType) fail(`${where}: configure steps need a nodeType (the node whose fields they edit)`);
      else if (!target) fail(`${where}: unknown nodeType '${s.nodeType}'`);
      else {
        for (const key of keys) if (!target.fields?.some(f => f.key === key)) fail(`${where}: ${s.nodeType} has no field '${key}'`);
        if (!onCanvas.has(s.nodeType)) fail(`${where}: configures a ${s.nodeType} node, but neither the starter code nor an earlier drag step puts one on the canvas`);
        // "Set the Case's Value" must not target the Switch (both store it in `condition`): when the
        // text names another node type with these fields, and not this one, nodeType is wrong.
        // Only "the Case's ..." / "the Case node" count: a bare word can be a field label ("Set Variable to x").
        const names = (type: string) => new RegExp(`\\b${(NODE_REGISTRY[type]?.label ?? type).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s| node)\\b`).test(s.instructionText);
        const others = Object.keys(NODE_REGISTRY).filter(type => type !== s.nodeType && names(type)
          && keys.every(key => NODE_REGISTRY[type].fields?.some(f => f.key === key)));
        if (others.length && !names(s.nodeType)) fail(`${where}: the instruction is about the ${others.join('/')} node, but nodeType is '${s.nodeType}'`);
      }
      // {{nodeId}} must resolve to that node: every field selector has to name one of its fields.
      for (const m of s.targetSelector.matchAll(/data-field="([\w-]+)"/g)) {
        if (!keys.includes(m[1])) fail(`${where}: targetSelector highlights field '${m[1]}', which the step doesn't check`);
      }
    } else if (s.nodeType) {
      fail(`${where}: nodeType is only for configure steps`);
    }
    // Connect selectors highlight the new node's Prev handle, or the source node's handle.
    if (s.connection && s.targetSelector.includes('{{nodeId}}')) {
      const handle = s.targetSelector.match(/data-handleid="([\w-]+)"/)?.[1];
      if (handle !== 'prev' && handle !== s.connection.fromHandle) {
        fail(`${where}: targetSelector highlights handle '${handle}', but the connection starts at '${s.connection.fromHandle}'`);
      }
    }
    if (s.stepType === 'drag') {
      const type = s.targetSelector.match(/palette-item-([\w-]+)/)?.[1];
      if (type) onCanvas.add(type);
    }
  });
}

// ---------------------------------------------------------------------------
// Level order
// ---------------------------------------------------------------------------
const registryTypes = Object.keys(NODE_REGISTRY);
/** The node a level is about: its own type, or the one a lesson practises. */
const itemFor = (type: string): NodeRegistryItem | undefined => NODE_REGISTRY[type] ?? NODE_REGISTRY[overlay[type]?.lessonOn ?? ''];
for (const type of Object.keys(overlay)) {
  if (NODE_REGISTRY[type] && overlay[type].lessonOn) fail(`${type}.lessonOn: a node has its own level; lessonOn is for entries that aren't a node type`);
  if (overlay[type].lessonOn && !overlay[type].tutorialSteps?.length) fail(`${type}: a lesson needs its own tutorialSteps`);
  if (!itemFor(type)) warn(`node_tutorials.json has content for '${type}', which is not in NODE_REGISTRY (renamed or removed?)`);
}
const stageOf = new Map<string, string>();
for (const stage of tutorials.levelStages ?? []) {
  for (const type of stage.levels) {
    if (stageOf.has(type)) fail(`levelStages lists '${type}' twice (in '${stageOf.get(type)}' and '${stage.title}')`);
    stageOf.set(type, stage.title);
  }
}
const curatedOrder = [...stageOf.keys()].filter(type => {
  if (!itemFor(type)) { warn(`levelStages lists unknown node type '${type}'`); return false; }
  return true;
});
const categoryRank = (c: string) => {
  const i = (NODE_CATEGORY_ORDER as readonly string[]).indexOf(c);
  return i < 0 ? NODE_CATEGORY_ORDER.length : i;
};
const unordered = registryTypes
  .filter(t => !curatedOrder.includes(t))
  .sort((a, b) => categoryRank(NODE_REGISTRY[a].category) - categoryRank(NODE_REGISTRY[b].category)
    || registryTypes.indexOf(a) - registryTypes.indexOf(b));
if (unordered.length && tutorials.levelStages) {
  warn(`not in levelStages, appended at the end: ${unordered.join(', ')}`);
}
const levelOrder = [...new Set([...curatedOrder, ...unordered])];
const hostOf = (type: string) => overlay[type]?.taughtIn;
for (const type of levelOrder) {
  const host = hostOf(type);
  if (!host) continue;
  if (!NODE_REGISTRY[host] || hostOf(host)) fail(`${type}.taughtIn: '${host}' must be a node type with a level of its own`);
  else if (levelOrder.indexOf(host) > levelOrder.indexOf(type)) fail(`${type}.taughtIn: '${host}' must come before '${type}' in levelStages`);
}
/** Where a node is first taught: its own level, or the level it is taught in. */
const taughtAtIndex = (type: string) => levelOrder.indexOf(hostOf(type) ?? type);

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
const seenIds = new Map<string, string>();
const nodes = levelOrder.map((type, levelIndex) => {
  const item = itemFor(type)!;
  const t = overlay[type] ?? {};
  const id = nodeIdFor(type);
  if (seenIds.has(id)) fail(`id '${id}' is used by both '${seenIds.get(id)}' and '${type}'`);
  seenIds.set(id, type);

  // A level's starting program may only use nodes taught by earlier levels: Break's starter is a
  // for loop, so Break must come after For. (Drag steps may still bring in a new node, like the
  // Include in Printf: the card defines a node before its drag step.)
  for (const used of new Set(parseCodeToNodes(t.starterCode ?? starterCode(item)).nodes.map(n => (n.data as { type?: string }).type ?? ''))) {
    const taughtAt = taughtAtIndex(used);
    if (used && used !== type && taughtAt > levelIndex) {
      fail(`levelStages: ${type} (level ${levelIndex + 1}) starts with a ${used} node, but ${used} is only taught at level ${taughtAt + 1}`);
    }
  }

  const code = deriveCode(item);
  const fields = deriveFields(item, t.fields, code.fallbacks);
  const headers = detectHeaders(code.exampleOutput);
  const program = t.completeProgram ?? completeProgram(item);

  const auto: string[] = [];
  let description = t.description;
  if (!description) {
    auto.push('description');
    description = `The ${item.label} node is part of SeeC's ${item.category} group. `
      + `With its default settings it generates the C code: ${code.exampleOutput.trim() || '(nothing on its own)'}`;
  }
  // The first sentence: up to the first ". " (a dot inside a word, like stdio.h, doesn't end it).
  const summary = t.summary?.trim() || (description.match(/^.+?[.!?](?=\s|$)/s)?.[0] ?? description).trim();
  if (summary.length > 220) warn(`${type}: summary is ${summary.length} characters; add a shorter 'summary' to node_tutorials.json`);
  let reference = t.w3schoolsReference;
  if (!reference) {
    auto.push('w3schoolsReference');
    const page = FALLBACK_REFERENCE[item.category] ?? 'c_intro';
    reference = { url: `https://www.w3schools.com/c/${page}.php`, topic: `${item.category} (closest general topic)` };
  }
  let steps = t.tutorialSteps;
  if (t.taughtIn) steps = []; // played as part of its host's level
  else if (steps?.length) checkSteps(item, steps, t.starterCode ?? starterCode(item));
  else { auto.push('tutorialSteps'); steps = autoSteps(item, fields); }

  if (auto.length) warn(`${type}: auto-generated ${auto.join(', ')} (add an entry to node_tutorials.json)`);

  // Default: the previous level you can actually play (not a node taught inside another level).
  const previous = levelOrder.slice(0, levelIndex).filter(p => !hostOf(p)).at(-1);
  const prereqTypes = t.prerequisites ?? (t.taughtIn ? [t.taughtIn] : previous ? [previous] : []);
  const prerequisites = prereqTypes.flatMap(p => {
    if (!itemFor(p)) { fail(`node_tutorials.json: ${type}.prerequisites lists unknown node type '${p}'`); return []; }
    return [nodeIdFor(p)];
  });

  return {
    id,
    seecNodeType: item.type,
    displayName: t.displayName ?? item.label,
    // The node's own name ("Switch"), when the level is called something else ("Switch and Case").
    ...(t.displayName && t.displayName !== item.label ? { nodeLabel: item.label } : {}),
    category: item.category,
    levelIndex,
    difficulty: t.difficulty ?? 'beginner',
    // The learning stage the level list groups it under; a level missing from levelStages goes under "More".
    stage: stageOf.get(type) ?? 'More',
    prerequisites,
    description,
    summary,
    learningObjectives: t.learningObjectives ?? [],
    color: item.color,
    layout: item.layout ?? 'vertical',
    ...(item.syntax ? { syntax: Array.isArray(item.syntax) ? item.syntax : [item.syntax] } : {}),
    ...(item.tailSyntax ? { tailSyntax: item.tailSyntax } : {}),
    handles: deriveHandles(item),
    fields,
    cCodeTemplate: {
      template: code.template,
      ...(code.variants.length ? { variants: code.variants } : {}),
      requiredHeaders: headers,
      exampleOutput: code.exampleOutput,
      completeProgram: program,
    },
    w3schoolsReference: { contentSelector: '#main', additionalUrls: [], ...reference },
    tutorialSteps: steps,
    starterCode: t.starterCode ?? starterCode(item),
    commonMistakes: t.commonMistakes ?? [],
    ...(t.theoryNote ? { theoryNote: t.theoryNote } : {}),
    ...(t.taughtIn ? { taughtIn: nodeIdFor(t.taughtIn) } : {}),
    ...(t.lessonOn ? { lesson: true } : {}),
    autoGenerated: auto,
  };
});

const registry = {
  $schema: './nodeRegistrySchema.json',
  $comment: 'GENERATED by scripts/export_registry.ts from src/components/Nodes.tsx and rag/node_tutorials.json. Do not edit by hand.',
  schemaVersion: '1.1.0',
  nodes,
};
const json = JSON.stringify(registry, null, 2) + '\n';

for (const w of warnings) console.warn(`warning: ${w}`);
for (const e of errors) console.error(`error: ${e}`);
if (errors.length || (STRICT && warnings.length)) {
  console.error(`\nexport_registry: ${errors.length} error(s), ${warnings.length} warning(s); ${relative(ROOT, OUT_PATH)} not written.`);
  process.exit(1);
}

const rel = relative(ROOT, OUT_PATH);
if (CHECK) {
  const current = existsSync(OUT_PATH) ? readFileSync(OUT_PATH, 'utf8') : '';
  if (current !== json) {
    console.error(`${rel} is out of date with Nodes.tsx. Run: npm run export-registry`);
    process.exit(1);
  }
  console.log(`${rel} is up to date (${nodes.length} nodes).`);
} else {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, json, 'utf8');
  const curated = nodes.filter(n => n.autoGenerated.length === 0).length;
  console.log(`Wrote ${rel}: ${nodes.length} nodes (${curated} fully curated, ${nodes.length - curated} with auto-generated content).`);
}
