/** One browser tab's connection: its files, and the program or debugger it is running. */
import type { ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { WebSocket } from 'ws';
import type { ServerEvent, ServerMessage } from '../src/shared/protocol.ts';
import { SESSION_FILES_DIR, executable } from './config.ts';
import { errorText, log, sanitizeDiagnosticText } from './log.ts';
import { stopGdb, type DebugSession } from './gdb.ts';
import { getToolPath, type Tool } from './toolchain.ts';

export interface ClientSession {
  id: string;
  ws: WebSocket;
  /** The session's own folder, deleted when it closes. */
  dir: string;
  runningProcess: ChildProcess | null;
  debug: DebugSession | null;
  /** Set once the socket closes so in-flight compiles don't spawn orphaned processes. */
  closed: boolean;
  /** Incremented per run, debug or stop request (see beginRequest). */
  requestToken: number;
  /** Program input sent while a run is still compiling: written to the program as soon as it starts
   *  (the tutorial's Run & check sends its Program input box this way). null = not compiling. */
  pendingInput: string[] | null;
  /** How much the program has printed, and the part not sent yet (see send). */
  printed: number;
  unsentOutput: string;
  outputTimer: NodeJS.Timeout | null;
}

/** A program that prints more than this is stopped: it's almost always a loop that never ends. */
const MAX_OUTPUT_CHARS = 1_000_000;
/** Output is sent at most this often: a message per printf in a long loop freezes the page. */
const OUTPUT_BATCH_MS = 100;

const sessions = new Set<ClientSession>();

export const uniqueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function openSession(ws: WebSocket): ClientSession {
  const id = uniqueId();
  const dir = path.join(SESSION_FILES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const session: ClientSession = {
    id, ws, dir, runningProcess: null, debug: null, closed: false, requestToken: 0, pendingInput: null,
    printed: 0, unsentOutput: '', outputTimer: null,
  };
  sessions.add(session);
  return session;
}

function endSession(session: ClientSession) {
  session.closed = true;
  sessions.delete(session);
  stopEverything(session);
}

// removeOldSessionFiles tries again later
const reportLeftFolder = (session: ClientSession) => (error: unknown) =>
  log(`✗ Couldn't delete ${session.dir}: ${errorText(error)}`);

export function closeSession(session: ClientSession) {
  endSession(session);
  // On Windows a killed program holds its .exe until it's really gone, which takes a few seconds
  // when GDB was running it. Retried in the background (about 9 s in all): the server stays responsive.
  fs.promises.rm(session.dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
    .catch(reportLeftFolder(session));
}

/** For shutdown, right before the process exits: nothing can be left to the background. */
export function closeAllSessions() {
  const open = [...sessions];
  open.forEach(endSession);
  for (const session of open) {
    try {
      fs.rmSync(session.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (error) {
      reportLeftFolder(session)(error);
    }
  }
}

/** Stops the session's program and debugger. */
export function stopEverything(session: ClientSession) {
  session.pendingInput = null;
  // Detached first: the exit of a process that was stopped on purpose is not reported to the client.
  const child = session.runningProcess;
  session.runningProcess = null;
  child?.kill();
  const debug = session.debug;
  session.debug = null;
  if (debug) stopGdb(debug);
}

/**
 * Stops what the session was doing and starts a new request. The returned function says whether that
 * request is still the latest one: ask it after every wait, and give up when it isn't.
 */
export function beginRequest(session: ClientSession): () => boolean {
  stopEverything(session);
  session.printed = 0;
  session.unsentOutput = ''; // belongs to the program that was just stopped
  const token = ++session.requestToken;
  return () => !session.closed && token === session.requestToken;
}

/** In a folder of this request's own: an earlier GCC may still be writing, and Windows holds the .exe
 *  of a program that was just stopped. */
export function sourceAndExe(session: ClientSession, name: string) {
  const dir = path.join(session.dir, String(session.requestToken));
  fs.mkdirSync(dir, { recursive: true });
  return { source: path.join(dir, `${name}.c`), exe: path.join(dir, executable(name)) };
}

function post(session: ClientSession, event: ServerEvent, text: string) {
  if (session.ws.readyState !== WebSocket.OPEN) return;
  session.ws.send(JSON.stringify({ event, text } satisfies ServerMessage));
}

/** `more`: the program may go on, so a \r at the end waits for its \n (apart they'd look like two new lines). */
function flushOutput(session: ClientSession, more = false) {
  if (session.outputTimer) clearTimeout(session.outputTimer);
  session.outputTimer = null;
  const kept = more && session.unsentOutput.endsWith('\r') ? '\r' : '';
  const text = session.unsentOutput.slice(0, session.unsentOutput.length - kept.length);
  session.unsentOutput = kept;
  if (text) post(session, 'Outputs', text);
}

/** Output goes out in batches; anything else sends the waiting output first, so the order stays right. */
export function send(session: ClientSession, event: ServerEvent, text: string) {
  if (event === 'Outputs') {
    session.unsentOutput += text;
    session.outputTimer ??= setTimeout(() => flushOutput(session, true), OUTPUT_BATCH_MS);
    return;
  }
  flushOutput(session);
  post(session, event, text);
}

/** Passes on what the program printed, and stops one that prints without end. */
export function sendPrinted(session: ClientSession, text: string, isError = false) {
  if (!text || session.printed > MAX_OUTPUT_CHARS) return;
  session.printed += text.length;
  if (isError) send(session, 'Error', sanitizeDiagnosticText(text));
  else send(session, 'Outputs', text);
  if (session.printed <= MAX_OUTPUT_CHARS) return;
  send(session, 'Error', 'The program printed too much, so it was stopped. Check that its loop ends.');
  if (session.debug) {
    stopEverything(session);
    send(session, 'Status', 'Debug session stopped.');
  } else {
    session.runningProcess?.kill(); // its exit is reported as usual
  }
}

/** The tool's path; when it's missing the client is told and null returned. */
export function requireTool(session: ClientSession, name: Tool): string | null {
  const toolPath = getToolPath(name);
  if (!toolPath) {
    const label = name.toUpperCase();
    log(`✗ ${label} not found`);
    send(session, 'Error', `${label} not found. Please install ${label} or place a portable version in the gcc folder.`);
  }
  return toolPath;
}

/** Removes session folders left by earlier runs that were closed abruptly (a day old or more). */
export function removeOldSessionFiles() {
  if (!fs.existsSync(SESSION_FILES_DIR)) return;
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  for (const entry of fs.readdirSync(SESSION_FILES_DIR, { withFileTypes: true })) {
    const dir = path.join(SESSION_FILES_DIR, entry.name);
    try {
      if (entry.isDirectory() && fs.statSync(dir).mtimeMs < dayAgo) fs.rmSync(dir, { recursive: true, force: true });
    } catch { /* still in use: next time */ }
  }
}
