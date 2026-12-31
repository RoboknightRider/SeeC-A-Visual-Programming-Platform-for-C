/** Debug Mode: compiles for debugging, starts GDB, and steps through the program. */
import fs from 'fs';
import type { StepMode } from '../src/shared/protocol.ts';
import {
  askVariables, endStep, isInputLine, readGdb, releasePartial, runToMain, startGdb, step, takeFrame, takeOutput, type DebugSession,
} from './gdb.ts';
import { errorText, log } from './log.ts';
import { PRELUDE_FLAGS, hideUnbuffer, ignoreClosedStdin, unbufferOutput } from './runner.ts';
import { beginRequest, requireTool, send, sendPrinted, sourceAndExe, stopEverything, type ClientSession } from './session.ts';
import { compileC } from './toolchain.ts';

const POLL_MS = 50;
/** GDB's first start can take 20 s on a slow laptop (the antivirus scans it). */
const REACH_MAIN_TIMEOUT_MS = 60_000;
/** A step still going after this long is waiting for input, or in a slow or endless call. */
const SLOW_STEP_MS = 800;

function reportLine(session: ClientSession, state: 'Paused' | 'Waiting for input', line: number | null) {
  send(session, 'Status', line ? `${state} at line ${line}` : state);
  // Not while it waits for input: GDB and the program read the same stdin, so the question would be the input.
  if (state === 'Paused' && session.debug) askVariables(session.debug);
}

export async function startDebugging(session: ClientSession, code: string) {
  const isCurrent = beginRequest(session);
  const gccPath = requireTool(session, 'gcc');
  if (!gccPath) return;

  try {
    const { source, exe } = sourceAndExe(session, 'SeeC_Debug_Workspace');
    const debugCode = unbufferOutput(code);
    fs.writeFileSync(source, debugCode);
    const compiled = await compileC(gccPath, source, exe, ['-g', '-O0', '-Wall', '-Wextra', ...PRELUDE_FLAGS]);
    if (!isCurrent()) return;
    if (compiled.startError) return send(session, 'Error', `Compiler error: ${compiled.startError}`);
    if (!compiled.ok) return send(session, 'Error', `Debug compilation error:\n${hideUnbuffer(compiled.output)}`);

    const gdbPath = requireTool(session, 'gdb');
    if (gdbPath) openDebugger(session, startGdb(gdbPath, exe, debugCode));
  } catch (error) {
    log(`✗ Debug failed: ${errorText(error)}`);
    if (!isCurrent()) return;
    stopEverything(session);
    send(session, 'Error', `Debug error: ${errorText(error)}`);
  }
}

function forwardOutput(session: ClientSession, debug: DebugSession) {
  const { output, complaints } = takeOutput(debug);
  sendPrinted(session, output);
  sendPrinted(session, complaints, true);
}

function openDebugger(session: ClientSession, debug: DebugSession) {
  session.debug = debug;
  // False once it was stopped or replaced: a late message must not reach a newer session.
  const isCurrent = () => session.debug === debug;
  ignoreClosedStdin(debug.gdb);

  debug.gdb.stdout?.setEncoding('utf8').on('data', (text: string) => {
    if (!isCurrent()) return;
    readGdb(debug, text);
    forwardOutput(session, debug);
    const frame = takeFrame(debug);
    if (frame) send(session, 'Variables', JSON.stringify(frame));
  });
  // The program's own stderr: GDB writes its complaints to stdout.
  debug.gdb.stderr?.setEncoding('utf8').on('data', (text: string) => {
    if (isCurrent()) sendPrinted(session, text, true);
  });

  const startedAt = Date.now();
  const waitForMain = setInterval(() => {
    if (!isCurrent()) return clearInterval(waitForMain);
    const timedOut = Date.now() - startedAt > REACH_MAIN_TIMEOUT_MS;
    if (debug.currentLine === null && !debug.completed && !timedOut) return;

    clearInterval(waitForMain);
    if (debug.currentLine !== null) return reportLine(session, 'Paused', debug.currentLine);
    stopEverything(session);
    if (debug.completed) send(session, 'Status', `Debug process exited with code ${debug.exitCode}`);
    else send(session, 'Error', 'GDB runtime error: debugger did not reach main() in time.');
  }, POLL_MS);

  debug.gdb.on('error', (error) => {
    log(`✗ GDB error: ${error.message}`);
    if (!isCurrent()) return;
    stopEverything(session);
    send(session, 'Error', `GDB runtime error: ${error.message}`);
  });

  // If GDB exits on its own (crash, killed externally), release the session so the client isn't stuck.
  debug.gdb.on('close', (code) => {
    if (!isCurrent()) return;
    log(`ℹ GDB exited with code ${code}`);
    stopEverything(session);
    send(session, 'Status', 'Debug session stopped.');
  });

  runToMain(debug);
}

export function stepDebugger(session: ClientSession, mode: StepMode) {
  const { debug } = session;
  if (!debug) return send(session, 'Error', 'No active debug session running');
  if (debug.waitingForInput) return reportLine(session, 'Waiting for input', debug.currentLine);
  if (debug.currentLine === null) return; // still starting: the program hasn't reached main yet
  if (debug.stepPoll) return; // the last step is still going

  const pausesBefore = debug.pauses;
  const startedAt = Date.now();
  let toldStillRunning = false;
  step(debug, mode);

  // stopEverything and endStep both end this poll.
  debug.stepPoll = setInterval(() => {
    const line = debug.currentLine;
    const slow = Date.now() - startedAt > SLOW_STEP_MS;
    if (slow) {
      releasePartial(debug);
      forwardOutput(session, debug);
      if (session.debug !== debug) return; // it printed too much
    }
    if (debug.crash) {
      stopEverything(session);
      send(session, 'Error', `The program crashed at line ${line} (${debug.crash}).`);
      send(session, 'Status', 'Debug session stopped.');
    } else if (debug.completed) {
      stopEverything(session);
      send(session, 'Status', `Debug process exited with code ${debug.exitCode}`);
    } else if (debug.pauses > pausesBefore || debug.stepRefused) {
      endStep(debug);
      reportLine(session, 'Paused', line);
    } else if (slow && !debug.waitingForInput && !toldStillRunning) {
      if (isInputLine(debug, line)) {
        debug.waitingForInput = true;
        reportLine(session, 'Waiting for input', line);
      } else {
        toldStillRunning = true;
        send(session, 'Status', `Line ${line} is still running. If your program asks for input, type it below.`);
      }
    }
  }, POLL_MS);
}
