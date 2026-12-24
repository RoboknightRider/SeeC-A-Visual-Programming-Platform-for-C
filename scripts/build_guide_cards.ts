/**
 * build_guide_cards.ts: writes rag/dataset_guide_cards.jsonl, the tutor's guide cards.
 *
 *   npx tsx scripts/build_guide_cards.ts            (npm run build-cards)
 *                                                   (a program unchanged since the last build isn't run again)
 *   npx tsx scripts/build_guide_cards.ts --check    run every program; exit 1 if the file is out of date
 *
 * A person writes a card's C program and its explanation (scripts/guide_cards/*.ts). Everything
 * said about SeeC is derived, so a card can't name a node, field, option or handle that doesn't exist:
 *   program -> SeeC's parser -> nodes and edges -> the node list and the wiring steps
 *           -> SeeC's generator -> the C code shown, which is compiled with -Wall -Wextra, run,
 *              and compared with the output the author expected.
 * Cards about the app itself (app.ts) have no program: the buttons and titles they name in **bold**
 * are looked up in the app's source instead.
 * Any mismatch stops the build.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Node } from '@xyflow/react';
import { getToolPath } from '../server/toolchain.ts';
import { NODE_REGISTRY } from '../src/components/Nodes';
import { generateCCode } from '../src/services/codeGenerator';
import { parseCodeToNodes } from '../src/services/codeParser';
import { describeNodes, tick } from '../src/services/nodeGuide';
import type { AppCardSource, CardSource } from './guide_cards/types';
import { APP_CARDS } from './guide_cards/app';
import { NODE_CARDS } from './guide_cards/nodes';
import { LIBRARY_CARDS } from './guide_cards/library';
import { RECIPE_CARDS, BOUNDARY_CARDS } from './guide_cards/recipes';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'rag', 'dataset_guide_cards.jsonl');
const CARDS = [...NODE_CARDS, ...LIBRARY_CARDS, ...RECIPE_CARDS, ...BOUNDARY_CARDS];

const GCC = getToolPath('gcc');
if (!GCC) { console.error('GCC not found: put a portable copy in ./gcc, or install it.'); process.exit(1); }

const CHECK = process.argv.includes('--check');
/** Programs already verified by the last build: code and input -> what it printed. */
const verified = new Map<string, string>();
if (!CHECK && existsSync(OUT)) {
  for (const line of readFileSync(OUT, 'utf8').split('\n').filter(Boolean)) {
    const old = JSON.parse(line);
    if (old.code && old.expected_output !== null) verified.set(`${old.code}\0${old.stdin}`, old.expected_output);
  }
}

const typeOf = (n: Node) => n.data.type as string;

function wrap(code: string): string {
  if (/\bint main\s*\(/.test(code)) return code;
  return `#include <stdio.h>\nint main() {\n${code}\nreturn 0;\n}`;
}

function run(cmd: string, args: string[], stdin = ''): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(done => {
    const child = execFile(cmd, args, { timeout: 20_000 }, (err, stdout, stderr) =>
      done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout.replace(/\r\n/g, '\n'), stderr }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(stdin);
  });
}

async function build(card: CardSource, index: number, dir: string) {
  const problems: string[] = [];
  const { nodes, edges } = parseCodeToNodes(wrap(card.code));
  const code = generateCCode(nodes, edges);
  // Round trip: the canvas a learner builds from the card gives this same program again.
  const again = parseCodeToNodes(code);
  if (generateCCode(again.nodes, again.edges) !== code) problems.push('code changes when it is imported again');

  const { needed, steps, problems: stepProblems } = describeNodes(nodes, edges);
  problems.push(...stepProblems);
  const types = new Set(nodes.map(typeOf));
  for (const t of card.teaches ?? []) if (!types.has(t)) problems.push(`does not use the ${t} node it teaches`);
  if (types.has('literal') && !card.teaches?.includes('literal')) {
    problems.push(`needs a Literal node: ${nodes.filter(n => typeOf(n) === 'literal').map(n => n.data.value).join(' | ')}`);
  }
  for (const n of nodes) if (typeOf(n) === 'function-call' && !/^[A-Za-z_]\w*$/.test(String(n.data.varName))) problems.push('odd function call');
  if (card.asks.length < 2 || [card.goal, card.why, card.tip].some(s => s.length < 40)) problems.push('text is too short');

  const c = join(dir, `${index}.c`), exe = join(dir, `${index}.exe`);
  let stdout = verified.get(`${code}\0${card.stdin ?? ''}`) ?? '';
  const known = stdout !== '' && stdout === card.output;
  if (!known) writeFileSync(c, code);
  const compiled = known ? { code: 0, stdout: '', stderr: '' } : await run(GCC!, ['-Wall', '-Wextra', c, '-o', exe, '-lm']);
  if (known) { /* same program, same input, same expected output as the last build */ }
  else if (compiled.code !== 0 || compiled.stderr.trim()) problems.push(`gcc: ${compiled.stderr.trim()}`);
  else {
    const ran = await run(exe, [], card.stdin);
    stdout = ran.stdout;
    if (ran.code !== 0) problems.push(`exit code ${ran.code}`);
    const ok = typeof card.output === 'string' ? stdout === card.output : card.output.test(stdout);
    if (!ok) problems.push(`printed ${JSON.stringify(stdout)}, expected ${card.output instanceof RegExp ? card.output : JSON.stringify(card.output)}`);
  }

  const input = card.stdin ? ` when you type ${card.stdin.trim().split('\n').map(tick).join(', then ')}` : '';
  const shown = typeof card.output === 'string' ? stdout : null;
  const answer = [
    `## ${card.title}`,
    `**Goal**\n\n${card.goal}`,
    `**Nodes needed**\n\n${needed.join(', ')}`,
    `**Step by step**\n\n${steps.join('\n')}`,
    `**Why and what happens**\n\n${card.why}`,
    `SeeC writes this C code:\n\`\`\`c\n${code.trim()}\n\`\`\``,
    shown === null ? 'The output changes from run to run.' : `It prints${input}:\n\`\`\`text\n${shown.trimEnd()}\n\`\`\``,
    `**Quick tip: if you get stuck**\n\n${card.tip}`,
  ].join('\n\n');

  return {
    problems,
    row: {
      id: card.id, category: card.category, difficulty: card.difficulty, title: card.title,
      questions: card.asks, node_types: [...types], nodes_needed: needed,
      messages: [{ role: 'user', content: card.asks[0] }, { role: 'assistant', content: answer }],
      // For the AI: C only. It copies what it reads, and SeeC adds the node steps itself (nodeGuide.ts).
      context: `${card.title}\n${card.goal}\n\`\`\`c\n${code.trim()}\n\`\`\`\nTip: ${card.tip}`,
      code, stdin: card.stdin ?? '', expected_output: shown,
    },
  };
}

/** Everything the app can show: the source of its interface, without line breaks inside text. */
const appSource = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
  .filter(f => /\.tsx?$/.test(f)).map(f => readFileSync(join(ROOT, 'src', f), 'utf8')).join('\n').replace(/\s+/g, ' ');

function buildAppCard(card: AppCardSource) {
  const problems: string[] = [];
  for (const text of [...card.steps, card.goal, card.why, card.tip]) {
    for (const [, name] of text.matchAll(/\*\*(.+?)\*\*/g)) {
      // As text of its own: between tags, quotes or brackets, or followed by a shortcut or a detail.
      const escaped = name.replace(/[.*+?^$[\]\\]/g, '\\$&');
      if (!new RegExp(`['"\`>}] ?(?:🤖 )?${escaped} ?(?:['"\`<{(:]|tutorial)`).test(appSource)) problems.push(`the app shows no "${name}"`);
    }
  }
  if (card.asks.length < 2) problems.push('needs two or more questions');
  const steps = card.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
  const answer = [
    `## ${card.title}`, card.goal, `**Step by step**\n\n${steps}`, `**Good to know**\n\n${card.why}`,
    `**Quick tip: if you get stuck**\n\n${card.tip}`,
  ].join('\n\n');
  return {
    problems,
    row: {
      id: card.id, category: 'app', difficulty: 'beginner', title: card.title, questions: card.asks, node_types: [], nodes_needed: [],
      messages: [{ role: 'user', content: card.asks[0] }, { role: 'assistant', content: answer }],
      context: `${card.title}\n${card.goal}\n${steps}\n${card.why}\nTip: ${card.tip}`.replace(/\*\*/g, ''),
      code: '', stdin: '', expected_output: null,
    },
  };
}

const ids = [...CARDS, ...APP_CARDS].map(c => c.id);
const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
const covered = new Set(NODE_CARDS.flatMap(c => c.teaches ?? []));
const failures: string[] = [
  ...duplicates.map(id => `duplicate id ${id}`),
  ...Object.keys(NODE_REGISTRY).filter(t => !covered.has(t)).map(t => `no card teaches the ${t} node`),
];

const dir = mkdtempSync(join(tmpdir(), 'seec-cards-'));
const rows: object[] = new Array(CARDS.length);
try {
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(3, cpus().length - 1)) }, async () => {
    while (next < CARDS.length) {
      const i = next++;
      const { problems, row } = await build(CARDS[i], i, dir);
      problems.forEach(p => failures.push(`${CARDS[i].id}: ${p}`));
      rows[i] = row;
    }
  }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const appRows = APP_CARDS.map(card => {
  const { problems, row } = buildAppCard(card);
  problems.forEach(p => failures.push(`${card.id}: ${p}`));
  return row;
});
if (failures.length) {
  console.error(`${failures.length} problem(s), nothing written:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
const text = [...rows, ...appRows].map(row => JSON.stringify(row)).join('\n') + '\n';
const tally = Object.entries(CARDS.reduce<Record<string, number>>((t, c) => ({ ...t, [c.category]: (t[c.category] ?? 0) + 1 }), {}));
const summary = `${CARDS.length + APP_CARDS.length} cards (${tally.map(([k, n]) => `${n} ${k}`).join(', ')}, ${APP_CARDS.length} app), every program compiled and ran as expected`;
if (CHECK) {
  const same = existsSync(OUT) && readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') === text;
  console.log(same ? `up to date: ${summary}` : 'rag/dataset_guide_cards.jsonl is out of date: run npm run build-cards');
  process.exit(same ? 0 : 1);
}
writeFileSync(OUT, text);
console.log(`wrote rag/dataset_guide_cards.jsonl: ${summary}`);
