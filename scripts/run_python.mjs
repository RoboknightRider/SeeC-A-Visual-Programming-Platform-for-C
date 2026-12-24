#!/usr/bin/env node
// Runs a Python script with an interpreter that has SeeC's packages (rag/requirements.txt): the
// repo's .venv, else the best one installed on this machine, so npm scripts work on Windows and
// macOS/Linux alike. Set PYTHON to override. Usage: node scripts/run_python.mjs <script.py> [args...]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [script, ...args] = process.argv.slice(2);
if (!script) {
  console.error('usage: node scripts/run_python.mjs <script.py> [args...]');
  process.exit(2);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
/** The import names of the packages in rag/requirements.txt. */
const PACKAGES = ['bs4', 'requests', 'jsonschema', 'fastapi', 'uvicorn', 'psutil'];

/** Every Python the Windows launcher knows, newest first. */
function launcherPythons() {
  const list = spawnSync('py', ['-0p'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
  return [...list.matchAll(/[A-Za-z]:\\.*?\.exe/g)].map(([exe]) => [exe]);
}

function* candidates() {
  if (process.env.PYTHON) yield [process.env.PYTHON];
  yield [path.join(ROOT, '.venv', ...(isWindows ? ['Scripts', 'python.exe'] : ['bin', 'python']))];
  if (isWindows) {
    yield* launcherPythons();
    yield ['py', '-3'];
  }
  yield* isWindows ? [['python'], ['python3']] : [['python3'], ['python']];
}

/** The packages this interpreter lacks; null when it doesn't start or is older than 3.10. */
function missingPackages([cmd, ...pre]) {
  const check = 'import sys, importlib.util as u; sys.exit(1) if sys.version_info < (3, 10) else '
    + 'print("missing:" + ",".join(m for m in sys.argv[1:] if u.find_spec(m) is None))';
  const r = spawnSync(cmd, [...pre, '-c', check, ...PACKAGES], { encoding: 'utf8', windowsHide: true });
  const found = r.status === 0 && r.stdout.match(/missing:(.*)/);
  return found ? found[1].trim().split(',').filter(Boolean) : null;
}

let python = null;
let missing = [];
for (const candidate of candidates()) {
  const lacks = missingPackages(candidate);
  if (!lacks) continue;
  if (!python || lacks.length < missing.length) [python, missing] = [candidate, lacks];
  // One that was asked for by name is used as it is.
  if (!missing.length || candidate[0] === process.env.PYTHON) break;
}
if (!python) {
  console.error('No Python 3.10+ found. Install Python or set the PYTHON environment variable.');
  process.exit(1);
}
if (missing.length) {
  console.error(`${python.join(' ')} lacks ${missing.join(', ')}. If this fails, install the packages: `
    + `"${python[0]}" ${[...python.slice(1), '-m pip install -r rag/requirements.txt'].join(' ')}`);
}

const [cmd, ...pre] = python;
// Unbuffered, so progress and log lines appear at once even when output is piped (npm run dev).
const result = spawnSync(cmd, [...pre, script, ...args], { stdio: 'inherit', env: { ...process.env, PYTHONUNBUFFERED: '1' } });
process.exit(result.status ?? 1);
