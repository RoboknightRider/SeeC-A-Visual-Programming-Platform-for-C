/**
 * check_import.ts: does C code still do the same after a trip through SeeC's nodes
 * (npm run check-import)? Each program is imported into nodes, written out again by SeeC, and both
 * versions are compiled and run: the output and the exit code must be the same. The trip is also
 * repeated once: the second result must equal the first.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { getToolPath } from '../../server/toolchain.ts';
import { generateCCode } from '../../src/services/codeGenerator';
import { parseCodeToNodes } from '../../src/services/codeParser';
import { PROGRAMS } from './import_programs';

function run(cmd: string, args: string[], stdin = ''): Promise<{ code: number; out: string; err: string }> {
  return new Promise(done => {
    const child = execFile(cmd, args, { timeout: 15_000 }, (e, out, err) =>
      done({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: out.replace(/\r\n/g, '\n'), err }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(stdin);
  });
}

const GCC = getToolPath('gcc');
if (!GCC) { console.error('GCC not found: put a portable copy in ./gcc, or install it.'); process.exit(1); }
const FLAGS = ['-include', 'stdio.h', '-include', 'stdlib.h', '-w'];
const dir = mkdtempSync(join(tmpdir(), 'seec-import-'));
const failures: string[] = [];
const only = process.argv.slice(2); // names, to check just those
const entries = Object.entries(PROGRAMS).filter(([name]) => !only.length || only.includes(name));
let next = 0;
async function worker() {
  while (next < entries.length) {
    const i = next++;
    const [name, { code, stdin }] = entries[i];
    const fail = (why: string) => failures.push(`${name}: ${why}`);
    try {
      const first = parseCodeToNodes(code);
      const written = generateCCode(first.nodes, first.edges);
      const second = parseCodeToNodes(written);
      const again = generateCCode(second.nodes, second.edges);
      if (again !== written) fail(`changes on a second import:\n${written}\n--- then\n${again}`);
      const results = [];
      for (const [k, source] of [code, written].entries()) {
        const c = join(dir, `${i}_${k}.c`), exe = join(dir, `${i}_${k}.exe`);
        writeFileSync(c, source);
        const built = await run(GCC!, [...FLAGS, c, '-o', exe, '-lm']);
        if (built.code !== 0) { results.push({ code: -99, out: built.err.slice(0, 500), err: '' }); continue; }
        results.push(await run(exe, [], stdin));
      }
      if (results[0].code === -99) fail(`the test program itself doesn't compile: ${results[0].out}`);
      else if (results[1].code === -99) fail(`SeeC's version doesn't compile: ${results[1].out}\n${written}`);
      else if (results[0].out !== results[1].out || results[0].code !== results[1].code) {
        fail(`${JSON.stringify(results[0])} became ${JSON.stringify(results[1])}\n${written}`);
      }
    } catch (error) { fail(`threw ${error instanceof Error ? error.stack : error}`); }
  }
}
try { await Promise.all(Array.from({ length: Math.max(1, Math.min(3, cpus().length)) }, worker)); }
finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } // Windows may still be scanning a file
if (failures.length) { console.error(`${failures.length} of ${entries.length} program(s) changed:\n\n- ${failures.join('\n\n- ')}`); process.exit(1); }
console.log(`ok: ${entries.length} programs do the same after a trip through nodes`);
