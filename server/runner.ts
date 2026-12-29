/** Run, program input, and Stop. */
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import { PROGRAM_STARTED_STATUS } from '../src/shared/protocol.ts';
import { errorText, log, sanitizeDiagnosticText } from './log.ts';
import { beginRequest, requireTool, send, sourceAndExe, stopEverything, type ClientSession } from './session.ts';
import { compileC } from './toolchain.ts';

/** GCC adds these itself, so the line numbers in errors and in the debugger match the code panel. */
export const PRELUDE_FLAGS = ['-include', 'stdio.h', '-include', 'stdlib.h'];

/** Turns off output buffering at the start of main (on main's own line), so text shows up as it's printed. */
const UNBUFFER = ' setvbuf(stdout, NULL, _IONBF, 0); setvbuf(stderr, NULL, _IONBF, 0);';
export const unbufferOutput = (code: string) => code.replace(/(\bmain\s*\([^)]*\)\s*\{)/, `$1${UNBUFFER}`);
/** Compiler messages quote the line of main: the learner didn't write that part of it. */
export const hideUnbuffer = (output: string) => output.split('\n').map((line, i, lines) => {
  // The ^ under a shortened line moves left with it, and so does the column in "program.c:1:90: error".
  // A second line under it holds GCC's suggestion, such as a missing ;
  if (/^ +\| /.test(line) && (lines[i - 1]?.includes(UNBUFFER) || lines[i - 2]?.includes(UNBUFFER))) return line.replace(' '.repeat(UNBUFFER.length), '');
  const [, source] = lines[i + 1]?.match(/^ *\d+ \| (.*)$/) ?? [];
  const start = source?.indexOf(UNBUFFER) ?? -1;
  if (start >= 0) {
    return line.replace(/^(.*?:\d+:)(\d+)(?=: )/, (_, place, column) => (
      place + (Number(column) > start + UNBUFFER.length ? Number(column) - UNBUFFER.length : column)));
  }
  return line.replace(UNBUFFER, '');
}).join('\n');

/** Writing to a program that has just exited raises 'error' on its stdin; unhandled, that would
 *  stop the whole server. */
export const ignoreClosedStdin = (child: ChildProcess) =>
  child.stdin?.on('error', (error) => log(`ℹ Input not delivered: ${error.message}`));

/** A program that prints more than this is stopped: it's almost always a loop that never ends. */
const MAX_OUTPUT_CHARS = 1_000_000;
/** Output is sent at most this often: a message per printf in a long loop freezes the page. */
const OUTPUT_BATCH_MS = 100;

export async function runProgram(session: ClientSession, code: string) {
  const isCurrent = beginRequest(session);
  const gccPath = requireTool(session, 'gcc');
  if (!gccPath) return;

  session.pendingInput = [];
  try {
    const { source, exe } = sourceAndExe(session, 'program');
    fs.writeFileSync(source, unbufferOutput(code));
    const compiled = await compileC(gccPath, source, exe, PRELUDE_FLAGS);
    if (!isCurrent()) return;

    const queuedInput = session.pendingInput ?? [];
    session.pendingInput = null;
    if (compiled.startError) send(session, 'Error', `Compiler error: ${compiled.startError}`);
    else if (!compiled.ok) send(session, 'Error', `Compilation error:\n${hideUnbuffer(compiled.output)}`);
    else startProgram(session, exe, queuedInput.join(''));
  } catch (error) {
    log(`✗ Run failed: ${errorText(error)}`);
    if (!isCurrent()) return;
    session.pendingInput = null;
    send(session, 'Error', `Internal error: ${errorText(error)}`);
  }
}

function startProgram(session: ClientSession, exe: string, input: string) {
  const child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  session.runningProcess = child;
  // False once the program was stopped or replaced by a newer run: it then reports nothing more.
  const isCurrent = () => session.runningProcess === child;

  ignoreClosedStdin(child);
  send(session, 'Status', PROGRAM_STARTED_STATUS);
  if (input) child.stdin.write(input);

  const flush = forwardOutput(session, child, isCurrent);

  child.on('close', (code) => {
    log(`✓ Process exited with code ${code}`);
    flush();
    if (!isCurrent()) return;
    session.runningProcess = null;
    // No code: it was stopped for printing too much.
    send(session, 'Status', `Process exited with code ${code ?? 1}`);
  });

  child.on('error', (error) => {
    log(`✗ Process error: ${error.message}`);
    if (!isCurrent()) return;
    session.runningProcess = null;
    send(session, 'Error', `Process error: ${error.message}`);
  });
}

/** Sends the program's output in batches and stops a program that prints without end. Returns a
 *  function that sends what is still waiting. */
function forwardOutput(session: ClientSession, child: ChildProcess, isCurrent: () => boolean) {
  let printed = 0;
  let unsent = '';
  let batchTimer: NodeJS.Timeout | null = null;

  const flush = () => {
    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = null;
    if (unsent && isCurrent()) send(session, 'Outputs', unsent);
    unsent = '';
  };

  const forward = (text: string, isError: boolean) => {
    if (!isCurrent() || printed > MAX_OUTPUT_CHARS) return;
    printed += text.length;
    if (isError) {
      flush(); // keeps the order of what was printed
      send(session, 'Error', sanitizeDiagnosticText(text));
    } else {
      unsent += text;
      batchTimer ??= setTimeout(flush, OUTPUT_BATCH_MS);
    }
    if (printed > MAX_OUTPUT_CHARS) {
      flush();
      send(session, 'Error', 'The program printed too much, so it was stopped. Check that its loop ends.');
      child.kill();
    }
  };

  child.stdout?.setEncoding('utf8').on('data', (text: string) => forward(text, false));
  child.stderr?.setEncoding('utf8').on('data', (text: string) => forward(text, true));
  return flush;
}

export function sendInput(session: ClientSession, input: string) {
  const line = input.endsWith('\n') ? input : `${input}\n`;
  const stdin = (session.debug?.gdb ?? session.runningProcess)?.stdin;
  if (stdin?.writable) {
    stdin.write(line);
  } else if (session.pendingInput) {
    session.pendingInput.push(line);
  } else {
    send(session, 'Error', 'No active run/debug session available for input.');
  }
}

export function stopExecution(session: ClientSession) {
  session.requestToken++; // a compile still in progress discards its result
  stopEverything(session);
  send(session, 'Status', 'Execution stopped by user.');
}
