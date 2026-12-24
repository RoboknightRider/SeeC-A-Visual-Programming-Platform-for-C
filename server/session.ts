/** One browser tab's connection: its files, and the program or debugger it is running. */
import type { ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { WebSocket } from 'ws';
import type { ServerEvent, ServerMessage } from '../src/shared/protocol.ts';
import { SESSION_FILES_DIR, executable } from './config.ts';
import { errorText, log } from './log.ts';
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
}

const sessions = new Set<ClientSession>();

export const uniqueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function openSession(ws: WebSocket): ClientSession {
  const id = uniqueId();
  const dir = path.join(SESSION_FILES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const session: ClientSession = {
    id, ws, dir, runningProcess: null, debug: null, closed: false, requestToken: 0, pendingInput: null,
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
  const token = ++session.requestToken;
  return () => !session.closed && token === session.requestToken;
}

export const sourceAndExe = (session: ClientSession, name: string) => ({
  source: path.join(session.dir, `${name}.c`),
  exe: path.join(session.dir, executable(name)),
});

export function send(session: ClientSession, event: ServerEvent, text: string) {
  if (session.ws.readyState !== WebSocket.OPEN) return;
  session.ws.send(JSON.stringify({ event, text } satisfies ServerMessage));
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
