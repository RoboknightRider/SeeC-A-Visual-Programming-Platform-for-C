/**
 * Evaluation of the level order (contribution C3: prerequisite-safe curriculum ordering).
 *
 *   node scripts/eval/evaluate_ordering.mjs        (or: npm run eval:ordering)
 *
 * A violation is a level whose starter code already contains a node type that is only taught at
 * a later level. It compares SeeC's 7-stage order with the flat `levelOrder` SeeC used before the
 * stages were introduced, with the palette-category order (Structure, Data, Control, I/O, Memory),
 * and with alphabetical order as a naive reference. Results go to eval/results/ordering.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { createServer } = await import(pathToFileURL(path.join(ROOT, 'node_modules/vite/dist/node/index.js')).href);
/** The flat level order in rag/node_tutorials.json before `levelStages` replaced it. */
const PREVIOUS_ORDER = ['main', 'printf', 'comment', 'variable', 'assignment', 'arithmetic', 'literal', 'scanf', 'include',
  'define', 'if', 'else-if', 'else', 'switch', 'case', 'break', 'while', 'do-while', 'for', 'continue', 'array',
  'function-def', 'function-call', 'return', 'globals', 'malloc', 'realloc', 'free'];

const server = await createServer({ root: ROOT, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false } });

try {
  const api = await server.ssrLoadModule('/src/services/tutorApi.ts');
  const { parseCodeToNodes } = await server.ssrLoadModule('/src/services/codeParser.ts');
  const { NODE_REGISTRY, NODE_CATEGORY_ORDER } = await server.ssrLoadModule('/src/components/Nodes.tsx');
  // Lessons introduce no node, so they have no place in an order of node types (export-registry checks theirs).
  const levels = api.getLevels().filter((l) => !l.lesson);
  const typeOf = (n) => n.data?.type;
  const uses = new Map(levels.map((l) => [l.seecNodeType,
    new Set(parseCodeToNodes(l.starterCode ?? '').nodes.map(typeOf).filter((t) => t && t !== l.seecNodeType))]));

  /** Violations of an order (array of node types). */
  function violations(order) {
    const index = new Map(order.map((t, i) => [t, i]));
    const list = [];
    for (const t of order) {
      for (const u of uses.get(t) ?? []) {
        if (index.has(u) && index.get(u) > index.get(t)) list.push({ level: t, levelNumber: index.get(t) + 1, uses: u, taughtAt: index.get(u) + 1 });
      }
    }
    return { violations: list.length, levelsAffected: new Set(list.map((v) => v.level)).size, details: list };
  }

  const stageOrder = [...levels].sort((a, b) => a.levelIndex - b.levelIndex).map((l) => l.seecNodeType);
  const registryOrder = Object.keys(NODE_REGISTRY);
  const categoryOrder = NODE_CATEGORY_ORDER.flatMap((cat) => registryOrder.filter((t) => NODE_REGISTRY[t].category === cat && uses.has(t)));
  const alphabetical = [...stageOrder].sort((a, b) => (NODE_REGISTRY[a]?.label ?? a).localeCompare(NODE_REGISTRY[b]?.label ?? b));

  const orders = {
    'Alphabetical (reference)': alphabetical,
    'Palette-category order': categoryOrder,
    'Previous flat order (before)': PREVIOUS_ORDER,
    'SeeC 7-stage order (now)': stageOrder,
  };
  const results = Object.fromEntries(Object.entries(orders).map(([name, order]) => [name, { levels: order.length, ...violations(order) }]));
  const dependencies = [...uses.values()].reduce((sum, s) => sum + s.size, 0);
  const out = { generatedAt: new Date().toISOString(), levels: levels.length, starterDependencies: dependencies, results };
  mkdirSync(path.join(ROOT, 'eval/results'), { recursive: true });
  writeFileSync(path.join(ROOT, 'eval/results/ordering.json'), `${JSON.stringify(out, null, 2)}\n`);

  console.log(`${levels.length} levels, ${dependencies} starter-code dependencies`);
  for (const [name, r] of Object.entries(results)) {
    console.log(`  ${name.padEnd(34)} violations ${String(r.violations).padStart(3)}, levels affected ${r.levelsAffected}${r.levels !== levels.length ? ` (only ${r.levels} levels)` : ''}`);
    if (!name.startsWith('Alphabetical')) for (const v of r.details) console.log(`      ${v.level} (level ${v.levelNumber}) starts with ${v.uses}, taught at level ${v.taughtAt}`);
  }
  console.log('Saved eval/results/ordering.json');
} finally {
  await server.close();
}
