/**
 * Evaluation of step validation (contribution C1: incremental validation with regression detection).
 *
 *   node scripts/eval/evaluate_validation.mjs        (or: npm run eval:validation)
 *
 * For every level it replays a correct solution step by step, then breaks earlier work on purpose
 * and measures whether SeeC notices. Four experiments:
 *
 *   A. Correct play: at every step, does the checker raise a false alarm? Is each correct step accepted?
 *   B. Step-time detection: at every step, delete an earlier node, delete an earlier connection or
 *      change an earlier configured value; is it flagged at that step (before anything compiles)?
 *   C. Run-step comparison with a baseline: the same mutations on the finished program, judged by
 *      Algorithm 1 (before compiling) and by output-only checking (compile with GCC, run, and match
 *      the expected output, as online judges do).
 *   D. Other kinds of mistakes, which the checker was never corrected on (A to C showed two weak spots
 *      that were then fixed): a changed value on any other node, and two nodes swapped. Step checker only.
 *      `npm run eval:validation -- --only-d` runs A, B and D without GCC and adds D to the saved results.
 *
 * Results go to eval/results/validation.json and are printed as tables.
 * Needs GCC (./gcc, or on PATH) for experiment C.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { createServer } = await import(pathToFileURL(path.join(ROOT, 'node_modules/vite/dist/node/index.js')).href);

const server = await createServer({
  root: ROOT, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});

const clone = (x) => JSON.parse(JSON.stringify(x));

// ----- regex → an example value that matches it (for configure steps) -----

/** A value that matches `source`, or null. Handles the simple patterns the tutorial uses. */
function exampleFor(source) {
  const attempt = (dropOptional) => {
    let out = '';
    let s = source.replace(/^\^/, '').replace(/\$$/, '');
    // first alternative at the top level
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '(') depth++;
      if (s[i] === ')') depth--;
      if (s[i] === '|' && depth === 0) { s = s.slice(0, i); break; }
    }
    for (let i = 0; i < s.length; i++) {
      let piece = '';
      const c = s[i];
      if (c === '\\') {
        const e = s[++i];
        piece = { d: '1', w: 'a', s: ' ', n: '\n', t: '\t' }[e] ?? e;
      } else if (c === '.') {
        piece = 'x';
      } else if (c === '[') {
        const end = s.indexOf(']', i + 2);
        const body = s.slice(i + 1, end);
        i = end;
        if (body.startsWith('^')) piece = /[x]/.test(body) ? 'y' : 'x';
        else piece = body[0] === '\\' ? ({ d: '1', w: 'a', s: ' ' }[body[1]] ?? body[1]) : body[0];
      } else if (c === '(') {
        // group: take its first alternative
        let d = 1, j = i + 1;
        while (j < s.length && d) { if (s[j] === '\\') j++; else if (s[j] === '(') d++; else if (s[j] === ')') d--; j++; }
        let inner = s.slice(i + 1, j - 1).replace(/^\?:/, '');
        const q = s[j];
        i = j - 1;
        if (/^\?[!=]/.test(inner)) continue; // a lookahead matches no characters
        if ((q === '?' || q === '*') && dropOptional) { i++; continue; }
        const sub = exampleFor(`^${inner}$`);
        if (sub === null) return null;
        piece = sub;
      } else {
        piece = c;
      }
      const q = s[i + 1];
      if (q === '*' || q === '?') { i++; piece = ''; } else if (q === '+') { i++; } else if (q === '{') {
        const close = s.indexOf('}', i + 1);
        const n = Number(s.slice(i + 2, close).split(',')[0]) || 1;
        piece = piece.repeat(n);
        i = close;
      }
      if (s[i + 1] === '?') i++; // lazy marker
      out += piece;
    }
    return out;
  };
  for (const drop of [false, true]) {
    try {
      const value = attempt(drop);
      if (value !== null && new RegExp(source).test(value)) return value;
    } catch { /* try the next way */ }
  }
  return null;
}

/** A value that does NOT match `source` (for the "changed value" mutation). */
function wrongValueFor(source, current) {
  for (const candidate of ['0', 'zz_wrong', '"changed"', '999', '']) {
    if (candidate !== current && !new RegExp(source).test(candidate)) return candidate;
  }
  return null;
}

// ----- GCC -----

const GCC = (await server.ssrLoadModule('/server/toolchain.ts')).getToolPath('gcc');
const ONLY_D = process.argv.includes('--only-d');
const HAVE_GCC = GCC !== null && !ONLY_D;
if (!GCC && !ONLY_D) {
  console.error('GCC not found: experiment C needs it. The saved results were not changed. Without GCC: npm run eval:validation -- --only-d');
  await server.close();
  process.exit(1);
}
const workDir = mkdtempSync(path.join(tmpdir(), 'seec-eval-'));
let compiles = 0;

/** Compiles and runs C code (each program once); returns { ok, stage, stdout }. */
const results = new Map();
function compileAndRun(code) {
  if (!results.has(code)) results.set(code, compileAndRunOnce(code));
  return results.get(code);
}
function compileAndRunOnce(code) {
  compiles++;
  const src = path.join(workDir, `p${compiles}.c`);
  const exe = path.join(workDir, `p${compiles}.exe`);
  writeFileSync(src, code);
  // Many broken programs don't compile: a syntax check says so without the slow link step.
  const check = spawnSync(GCC, ['-std=c11', '-w', '-fsyntax-only', src], { encoding: 'utf8', timeout: 120000 });
  if (check.status === 1) return { ok: false, stage: 'compile', stdout: '' };
  const c = spawnSync(GCC, ['-std=c11', '-w', src, '-o', exe, '-lm'], { encoding: 'utf8', timeout: 120000 });
  if (c.error) throw new Error(`GCC took too long; close other programs and try again (${c.error.message})`);
  if (c.status !== 0) return { ok: false, stage: 'compile', stdout: '' };
  const stdin = /\b(scanf|fgets)\s*\(/.test(code) ? '5\n3\n7\n2\n' : '';
  const run = (timeout) => spawnSync(exe, [], { input: stdin, encoding: 'utf8', timeout });
  // Out of time: an endless loop, or only a slow start on a busy computer. A second, longer try tells them apart.
  let r = run(5000);
  if (r.error?.code === 'ETIMEDOUT') r = run(15000);
  if (r.status !== 0) return { ok: false, stage: 'run', stdout: r.stdout?.slice(0, 1000) ?? '' };
  return { ok: true, stage: 'done', stdout: (r.stdout ?? '').replace(/\r\n/g, '\n') };
}

// ----- metrics -----

const ratio = (a, b) => (b ? a / b : NaN);
function scores({ tp, fp, fn, tn }) {
  const precision = ratio(tp, tp + fp), recall = ratio(tp, tp + fn);
  return {
    tp, fp, fn, tn, precision, recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    accuracy: ratio(tp + tn, tp + tn + fp + fn), fpr: ratio(fp, fp + tn),
  };
}
const pct = (x) => (Number.isNaN(x) ? '  n/a' : `${(100 * x).toFixed(1).padStart(5)}%`);

try {
  const api = await server.ssrLoadModule('/src/services/tutorApi.ts');
  const { parseCodeToNodes } = await server.ssrLoadModule('/src/services/codeParser.ts');
  const { generateCCode } = await server.ssrLoadModule('/src/services/codeGenerator.ts');
  const { NODE_REGISTRY } = await server.ssrLoadModule('/src/components/Nodes.tsx');
  const V = await server.ssrLoadModule('/src/components/tutorial/validation/index.ts');
  const type = (n) => V.typeOf(n);
  let uid = 0;

  /** Applies the correct action of `step` to `flow` (in place). Returns false if it couldn't. */
  function applyStep(level, step, flow) {
    if (step.stepType === 'drag') {
      const t = step.targetSelector.match(/palette-item-([\w-]+)/)?.[1];
      if (!t) return false;
      const reg = NODE_REGISTRY[t];
      flow.nodes.push({ id: `sim${uid++}`, type: t, position: { x: 0, y: 0 }, data: { label: reg?.label ?? t, type: t, ...clone(reg?.defaultData ?? {}) } });
      return true;
    }
    if (step.stepType === 'configure') {
      const fields = V.requiredFields(step);
      const types = V.configureTypes(step, level);
      const node = [...flow.nodes].reverse().find((n) => types.includes(type(n)));
      if (!node || !fields.length) return false;
      for (const f of fields) {
        const value = f.regex ? exampleFor(f.regex.source) : `${String(node.data[f.key] ?? '')}1`;
        if (value === null) return false;
        node.data[f.key] = value;
      }
      return true;
    }
    if (step.stepType === 'connect') {
      let ok = true;
      const links = api.requiredConnections(step);
      // Two links at once insert a node between two others (Printf → Return → Printf): the first
      // node of the type is the one to break open, as before.
      const inserting = links.length > 1;
      let placed = null; // the node the previous link connected to
      for (const c of links) {
        // Like a learner: from the newest node already in the program whose handle is free (the
        // second Else If's Body, not the first one's) to the newest node whose Prev is free (the one
        // just dragged in); otherwise the first / last node of the type, as before.
        const free = (n, handle, end) => !flow.edges.some((e) => (end === 'source'
          ? e.source === n.id && (e.sourceHandle ?? 'next') === handle
          : e.target === n.id && (e.targetHandle ?? 'prev') === handle));
        const inProgram = new Set();
        const roots = flow.nodes.filter((n) => NODE_REGISTRY[type(n)]?.hidePrevHandle);
        const queue = roots.map((n) => n.id);
        while (queue.length) {
          const id = queue.shift();
          if (inProgram.has(id)) continue;
          inProgram.add(id);
          for (const e of flow.edges) if (e.source === id) queue.push(e.target);
        }
        const froms = flow.nodes.filter((n) => type(n) === c.fromNodeType);
        const tos = flow.nodes.filter((n) => type(n) === c.toNodeType);
        // An insert's second link starts at the node the first one just placed (the new Array Access).
        const from = (placed && type(placed) === c.fromNodeType && placed)
          || (!inserting && [...froms].reverse().find((n) => inProgram.has(n.id) && free(n, c.fromHandle, 'source'))) || froms[0];
        // The newest node whose Prev is free: the one just dragged in, or when inserting, the node the
        // first link just unhooked (Malloc → the first Assign, not the last one).
        const to = [...tos].reverse().find((n) => n !== from && free(n, c.toHandle, 'target')) || tos.at(-1);
        if (!from || !to) { ok = false; continue; }
        flow.edges = flow.edges.filter((e) => !((e.source === from.id && (e.sourceHandle ?? 'next') === c.fromHandle)
          || (e.target === to.id && (e.targetHandle ?? 'prev') === c.toHandle)));
        flow.edges.push({ id: `e${uid++}`, source: from.id, target: to.id, sourceHandle: c.fromHandle, targetHandle: c.toHandle });
        placed = to;
      }
      return ok;
    }
    return true; // execute: nothing to place
  }

  /** Every way to break the earlier work in `flow` (one change each). */
  function mutations(level, index, flow) {
    const out = [];
    for (const node of flow.nodes) {
      const f = clone(flow);
      f.nodes = f.nodes.filter((n) => n.id !== node.id);
      f.edges = f.edges.filter((e) => e.source !== node.id && e.target !== node.id);
      out.push({ kind: 'delete node', what: type(node), flow: f });
    }
    for (const edge of flow.edges) {
      const f = clone(flow);
      f.edges = f.edges.filter((e) => e.id !== edge.id);
      const a = type(flow.nodes.find((n) => n.id === edge.source)), b = type(flow.nodes.find((n) => n.id === edge.target));
      out.push({ kind: 'delete connection', what: `${a}.${edge.sourceHandle ?? 'next'} -> ${b}`, flow: f });
    }
    level.tutorialSteps.slice(0, index).forEach((s) => {
      if (s.stepType !== 'configure') return;
      const types = V.configureTypes(s, level);
      const node = [...flow.nodes].reverse().find((n) => types.includes(type(n)));
      if (!node) return;
      for (const field of V.requiredFields(s)) {
        if (!field.regex) continue;
        const wrong = wrongValueFor(field.regex.source, String(node.data[field.key] ?? ''));
        if (wrong === null) continue;
        const f = clone(flow);
        f.nodes.find((n) => n.id === node.id).data[field.key] = wrong;
        out.push({ kind: 'change value', what: `${type(node)}.${field.key}`, flow: f });
      }
    });
    return out;
  }

  /** The mistakes of experiment D: values that mutations() leaves alone, and the ends of two connections exchanged. */
  function otherMutations(level, index, flow) {
    const out = [];
    const configured = level.tutorialSteps.slice(0, index).filter((s) => s.stepType === 'configure')
      .flatMap((s) => V.requiredFields(s).map((f) => ({ types: V.configureTypes(s, level), key: f.key, regex: f.regex })));
    flow.nodes.forEach((node, at) => {
      const newest = !flow.nodes.slice(at + 1).some((n) => type(n) === type(node));
      for (const field of NODE_REGISTRY[type(node)]?.fields ?? []) {
        const steps = configured.filter((c) => c.types.includes(type(node)) && c.key === field.key);
        // Not: an empty field, one the learner words freely, or one mutations() already changes.
        if (!String(node.data[field.key] ?? '').trim() || steps.some((c) => !c.regex || c.regex.test('777')) || (newest && steps.length)) continue;
        const f = clone(flow);
        f.nodes[at].data[field.key] = '777';
        out.push({ kind: 'change other value', what: `${type(node)}.${field.key}`, flow: f });
      }
    });
    const typeOfId = (id) => type(flow.nodes.find((n) => n.id === id));
    flow.edges.forEach((a, i) => flow.edges.slice(i + 1).forEach((b, j) => {
      if (a.source === b.target || b.source === a.target) return; // would make a loop
      const f = clone(flow);
      [f.edges[i].target, f.edges[i + 1 + j].target] = [b.target, a.target];
      if (generateCCode(f.nodes, f.edges) === generateCCode(flow.nodes, flow.edges)) return; // the same program
      const same = typeOfId(a.target) === typeOfId(b.target);
      out.push({ kind: same ? 'swap same type' : 'swap different types', what: `${typeOfId(a.target)} <-> ${typeOfId(b.target)}`, flow: f });
    }));
    return out;
  }

  const outputOk = (step, run) => {
    if (!run.ok) return false;
    const re = step.expectedValue ? new RegExp(step.expectedValue) : null;
    return re ? re.test(run.stdout) : true;
  };

  const A = { steps: 0, falseAlarms: [], accepted: 0, acceptable: 0, notSimulated: [] };
  const B = { byKind: {} };
  const D = { byKind: {}, missed: [] };
  const C = { levels: 0, excluded: [], alg: { tp: 0, fp: 0, fn: 0, tn: 0 }, out: { tp: 0, fp: 0, fn: 0, tn: 0 }, byKind: {}, beforeCompile: 0, missedByBoth: 0 };

  for (const level of api.getLevels()) {
    const flow = parseCodeToNodes(level.starterCode ?? '');
    flow.nodes = flow.nodes.map((n) => ({ ...n, data: { ...n.data } }));
    const execIndex = level.tutorialSteps.map((s) => s.stepType).lastIndexOf('execute');

    level.tutorialSteps.forEach((step, i) => {
      // A: correct play
      A.steps++;
      const alarm = V.regressionReason(step, level, flow);
      if (alarm) A.falseAlarms.push({ level: level.id, step: i + 1, message: alarm });

      // B: break earlier work at this step (only once there is earlier work)
      if (i > 0) {
        for (const m of mutations(level, i, flow)) {
          const k = (B.byKind[m.kind] ??= { cases: 0, detected: 0 });
          k.cases++;
          if (V.regressionReason(step, level, m.flow)) k.detected++;
        }
      }

      // D: at the run step, other kinds of mistakes
      if (i === execIndex) {
        for (const m of otherMutations(level, i, flow)) {
          const k = (D.byKind[m.kind] ??= { cases: 0, detected: 0 });
          k.cases++;
          if (V.regressionReason(step, level, m.flow)) k.detected++;
          else D.missed.push(`${level.displayName}: ${m.kind}, ${m.what}`);
        }
      }

      // C: at the run step, compare with output-only checking
      if (i === execIndex && HAVE_GCC) {
        const reference = compileAndRun(generateCCode(flow.nodes, flow.edges));
        if (!outputOk(step, reference)) {
          C.excluded.push({ level: level.id, reason: reference.ok ? 'reference output did not match' : `reference failed to ${reference.stage}` });
        } else {
          C.levels++;
          // the unbroken program: both checkers should accept it
          if (V.regressionReason(step, level, flow)) C.alg.fp++; else C.alg.tn++;
          C.out.tn++; // it matched (checked above)
          for (const m of mutations(level, i, flow)) {
            const k = (C.byKind[m.kind] ??= { cases: 0, alg: 0, out: 0 });
            k.cases++;
            const algFlag = Boolean(V.regressionReason(step, level, m.flow));
            const outFlag = !outputOk(step, compileAndRun(generateCCode(m.flow.nodes, m.flow.edges)));
            if (algFlag) { C.alg.tp++; k.alg++; C.beforeCompile++; } else C.alg.fn++;
            if (outFlag) { C.out.tp++; k.out++; } else C.out.fn++;
            if (!algFlag && !outFlag) C.missedByBoth++;
          }
        }
      }

      // apply the correct action, then check the step accepts it
      const before = V.takeBaseline(flow);
      const applied = applyStep(level, step, flow);
      if (!applied) { A.notSimulated.push(`${level.id} step ${i + 1} (${step.stepType})`); return; }
      if (step.stepType !== 'execute') {
        A.acceptable++;
        if (V.canvasStepPassed(step, level, flow, before)) A.accepted++;
        else A.notSimulated.push(`${level.id} step ${i + 1} (${step.stepType}): not accepted`);
      }
    });
  }

  const result = {
    generatedAt: new Date().toISOString(),
    levels: api.getLevels().length,
    A: { steps: A.steps, falseAlarms: A.falseAlarms.length, falseAlarmRate: ratio(A.falseAlarms.length, A.steps), correctStepsAccepted: A.accepted, correctStepsChecked: A.acceptable, details: A.falseAlarms, notSimulated: A.notSimulated },
    B: Object.fromEntries(Object.entries(B.byKind).map(([k, v]) => [k, { ...v, recall: ratio(v.detected, v.cases) }])),
    C: HAVE_GCC ? {
      levelsCompared: C.levels, excluded: C.excluded,
      algorithm1: scores(C.alg), outputOnly: scores(C.out),
      caughtBeforeCompile: ratio(C.beforeCompile, C.alg.tp + C.alg.fn), missedByBoth: C.missedByBoth,
      byKind: Object.fromEntries(Object.entries(C.byKind).map(([k, v]) => [k, { cases: v.cases, algorithm1Recall: ratio(v.alg, v.cases), outputOnlyRecall: ratio(v.out, v.cases) }])),
      compiles,
    } : 'skipped: gcc not found',
  };
  const dCases = Object.values(D.byKind);
  result.D = {
    cases: dCases.reduce((s, k) => s + k.cases, 0), detected: dCases.reduce((s, k) => s + k.detected, 0),
    byKind: Object.fromEntries(Object.entries(D.byKind).map(([k, v]) => [k, { ...v, recall: ratio(v.detected, v.cases) }])), missed: D.missed,
  };
  mkdirSync(path.join(ROOT, 'eval/results'), { recursive: true });
  const resultsFile = path.join(ROOT, 'eval/results/validation.json');
  const saved = ONLY_D ? { ...JSON.parse(readFileSync(resultsFile, 'utf8')), D: result.D } : result;
  writeFileSync(resultsFile, `${JSON.stringify(saved, null, 2)}\n`);

  console.log('\nA. Correct play');
  console.log(`   steps checked ${A.steps}, false alarms ${A.falseAlarms.length} (${pct(result.A.falseAlarmRate).trim()})`);
  console.log(`   correct steps accepted ${A.accepted}/${A.acceptable}${A.notSimulated.length ? `, not simulated: ${A.notSimulated.length}` : ''}`);
  console.log('\nB. Broken earlier work, flagged at the same step (before compiling)');
  for (const [k, v] of Object.entries(result.B)) console.log(`   ${k.padEnd(18)} ${String(v.detected).padStart(4)}/${String(v.cases).padEnd(4)} recall ${pct(v.recall)}`);
  if (HAVE_GCC) {
    const c = result.C;
    console.log(`\nC. Run step: Algorithm 1 vs output-only checking (${c.levelsCompared} levels; ${c.excluded.length} excluded)`);
    console.log('   method            precision recall    F1    FPR');
    for (const [name, s] of [['Output-only', c.outputOnly], ['Algorithm 1', c.algorithm1]]) {
      console.log(`   ${name.padEnd(16)} ${pct(s.precision)} ${pct(s.recall)} ${pct(s.f1)} ${pct(s.fpr)}   (TP ${s.tp}, FN ${s.fn}, FP ${s.fp}, TN ${s.tn})`);
    }
    for (const [k, v] of Object.entries(c.byKind)) console.log(`   ${k.padEnd(18)} n=${String(v.cases).padEnd(4)} Algorithm 1 ${pct(v.algorithm1Recall)}  output-only ${pct(v.outputOnlyRecall)}`);
    console.log(`   caught before compiling: ${pct(c.caughtBeforeCompile).trim()}; missed by both: ${c.missedByBoth}`);
    for (const e of c.excluded) console.log(`   excluded ${e.level}: ${e.reason}`);
  }
  console.log(`\nD. Other kinds of mistakes: ${result.D.detected}/${result.D.cases} caught (${pct(ratio(result.D.detected, result.D.cases)).trim()})`);
  for (const [k, v] of Object.entries(result.D.byKind)) console.log(`   ${k.padEnd(20)} ${String(v.detected).padStart(4)}/${String(v.cases).padEnd(4)} recall ${pct(v.recall)}`);

  console.log('\nSaved eval/results/validation.json');
} finally {
  await server.close();
  rmSync(workDir, { recursive: true, force: true });
}
