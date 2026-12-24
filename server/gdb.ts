/**
 * Talking to GDB through its machine interface (MI): reads its records and keeps track of where the
 * program is. The program's own output shares the stream and is separated from it here.
 */
import { spawn, type ChildProcess } from 'child_process';
import { StringDecoder } from 'string_decoder';
import { errorText, log } from './log.ts';

export interface DebugSession {
  gdb: ChildProcess;
  sourceLines: string[];
  /** Program output read but not sent to the client yet (see takeOutput). */
  stdout: string;
  stderr: string;
  currentLine: number | null;
  /** How many times the program has paused. A step is over when this goes up: comparing line numbers
   *  would miss a step that ends on the line it began on (a one-line loop, recursion). */
  pauses: number;
  /** GDB refused the last step (e.g. Step Out while in main). */
  stepRefused: boolean;
  completed: boolean;
  exitCode: number | null;
  /** What stopped the program when it crashed, e.g. "Segmentation fault". */
  crash: string | null;
  stepPoll: NodeJS.Timeout | null;
  waitingForInput: boolean;
}

/** Put before step commands, so GDB's refusal of one can be told from other errors. */
const STEP_TOKEN = '7';
const STEP_COMMANDS = { OVER: '-exec-next', INTO: '-exec-step', OUT: '-exec-finish' } as const;

export function startGdb(gdbPath: string, exe: string, source: string): DebugSession {
  return {
    gdb: spawn(gdbPath, ['-q', '--interpreter=mi2', exe], { windowsHide: true }),
    sourceLines: source.replace(/\r/g, '').split('\n'),
    stdout: '',
    stderr: '',
    currentLine: null,
    pauses: 0,
    stepRefused: false,
    completed: false,
    exitCode: null,
    crash: null,
    stepPoll: null,
    waitingForInput: false,
  };
}

const command = (session: DebugSession, text: string) => session.gdb.stdin?.write(`${text}\n`);

export function runToMain(session: DebugSession) {
  command(session, '-break-insert -f main');
  command(session, '-exec-run');
}

export function step(session: DebugSession, mode: keyof typeof STEP_COMMANDS) {
  session.stepRefused = false;
  command(session, STEP_TOKEN + STEP_COMMANDS[mode]);
}

export function endStep(session: DebugSession) {
  if (session.stepPoll) clearInterval(session.stepPoll);
  session.stepPoll = null;
  session.waitingForInput = false;
}

export function stopGdb(session: DebugSession) {
  endStep(session);
  try {
    if (session.gdb.stdin?.writable) command(session, '-gdb-exit');
    session.gdb.kill();
  } catch (error) {
    log(`✗ Error stopping GDB: ${errorText(error)}`);
  }
}

/** The program's output since the last call. */
export function takeOutput(session: DebugSession) {
  const { stdout, stderr } = session;
  session.stdout = '';
  session.stderr = '';
  return { stdout, stderr };
}

/** Whether the line the program is on reads the keyboard. */
export const isInputLine = (session: DebugSession, line: number | null) =>
  /\b(scanf|fscanf|gets|fgets|getchar|getc|fgetc)\b/.test(session.sourceLines[(line ?? 0) - 1] ?? '');

// ---------------------------------------------------------------------------
// Reading MI records
// ---------------------------------------------------------------------------
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
const decodeMiString = (value: string) => value.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c);

/** How GDB's own records start (*stopped, =thread-created, ^done...). The program's output shares
 *  the stream, and lines such as `*****` or `a=b` belong to it. */
const RECORD = String.raw`(?:\d*\^(?:done|running|connected|error|exit)\b|\*(?:stopped|running)\b|=[a-z]+-[a-z-]+,)`;
const RECORD_AT_START = new RegExp(`^${RECORD}`);
const RECORD_INSIDE = new RegExp(`${RECORD}|[~&@]"`);
const PROMPT = '(gdb)';

function readLine(session: DebugSession, line: string, endsWithNewline: boolean) {
  const trimmed = line.trim();
  if (!trimmed || trimmed === PROMPT) return;

  const stream = trimmed.match(/^(~|&|@)"((?:\\.|[^"\\])*)"$/);
  if (stream) {
    if (stream[1] === '@') session.stdout += decodeMiString(stream[2]);
    else if (stream[1] === '&') session.stderr += decodeMiString(stream[2]);
    return;
  }

  // Program output without a newline, then a GDB record on the same line.
  const inside = line.match(RECORD_INSIDE);
  if (inside?.index) {
    session.stdout += line.slice(0, inside.index);
    readLine(session, line.slice(inside.index), false);
    return;
  }

  if (!RECORD_AT_START.test(trimmed)) {
    session.stdout += endsWithNewline ? `${line}\n` : line;
  } else if (trimmed.startsWith(`${STEP_TOKEN}^error`)) {
    session.stepRefused = true;
  } else if (trimmed.startsWith('*stopped')) {
    readStop(session, trimmed);
  }
}

function readStop(session: DebugSession, record: string) {
  const line = record.match(/line="(\d+)"/);
  if (line) {
    session.currentLine = Number(line[1]);
  } else if (record.includes('reason="end-stepping-range"')) {
    // main has returned: only the system's own exit code is left, so let the program finish.
    command(session, '-exec-continue');
    return;
  }

  if (/reason="(?:signal-received|exited-signalled)"/.test(record)) {
    session.crash = record.match(/signal-meaning="([^"]+)"/)?.[1] ?? 'stopped by the system';
  }
  if (/reason="exited(?:-normally)?"/.test(record)) {
    session.completed = true;
    session.exitCode = parseInt(record.match(/exit-code="(\d+)"/)?.[1] ?? '0', 8); // GDB writes it in octal
  }
  session.pauses++;
}

/** Returns a function that reads one of GDB's streams, chunk by chunk, into the session. */
export function miReader(session: DebugSession) {
  const decoder = new StringDecoder('utf8'); // a character can be split over two chunks
  let buffer = '';
  return (chunk: Buffer) => {
    buffer = (buffer + decoder.write(chunk)).replace(/\r/g, '');
    for (;;) {
      const newline = buffer.indexOf('\n');
      const prompt = buffer.indexOf(PROMPT);
      if (newline === -1 && prompt === -1) return;
      const atPrompt = prompt !== -1 && (newline === -1 || prompt < newline);
      const line = buffer.slice(0, atPrompt ? prompt : newline);
      buffer = buffer.slice(atPrompt ? prompt + PROMPT.length : newline + 1);
      readLine(session, line, !atPrompt);
    }
  };
}
