/**
 * Talking to GDB through its machine interface (MI): reads its records and keeps track of where the
 * program is. The program's own output shares the stream and is separated from it here.
 */
import { spawn, type ChildProcess } from 'child_process';
import { INPUT_CALL_RE, type DebugFrame, type DebugVariable } from '../src/shared/protocol.ts';
import { codeOnly } from '../src/services/cText.ts';
import { errorText, log } from './log.ts';

export interface DebugSession {
  gdb: ChildProcess;
  sourceLines: string[];
  /** The start of a line whose end hasn't been read yet. */
  partial: string;
  /** Read but not sent to the client yet (see takeOutput): the program's output, and GDB's complaints. */
  output: string;
  complaints: string;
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
  /** The function the program is in. */
  func: string;
  /** Names of the program's global variables, asked for once before it starts. */
  globals: string[];
  /** Answers to askVariables so far; `frame` is ready to send (see takeFrame). */
  depth: number;
  globalValues: (string | null)[];
  frame: DebugFrame | null;
  /** Per call depth: the local variables whose declaration has run. */
  declared: Map<number, { func: string; names: Set<string> }>;
}

/** Put before step commands, so GDB's refusal of one can be told from other errors. */
const STEP_TOKEN = '7';
/** The same for the questions about variables, to know which answer is which. */
const TOKENS = { globals: '81', depth: '82', globalValue: '83', locals: '84' } as const;
const MAX_GLOBALS = 30;
const STEP_COMMANDS = { OVER: '-exec-next', INTO: '-exec-step', OUT: '-exec-finish' } as const;

export function startGdb(gdbPath: string, exe: string, source: string): DebugSession {
  return {
    gdb: spawn(gdbPath, ['-q', '--interpreter=mi2', exe], { windowsHide: true }),
    sourceLines: source.replace(/\r/g, '').split('\n'),
    partial: '',
    output: '',
    complaints: '',
    currentLine: null,
    pauses: 0,
    stepRefused: false,
    completed: false,
    exitCode: null,
    crash: null,
    stepPoll: null,
    waitingForInput: false,
    func: 'main',
    globals: [],
    depth: 1,
    globalValues: [],
    frame: null,
    declared: new Map(),
  };
}

const command = (session: DebugSession, text: string) => session.gdb.stdin?.write(`${text}\n`);

export function runToMain(session: DebugSession) {
  command(session, '-gdb-set print null-stop on'); // "Ada", not "Ada", '\\000' <repeats 16 times>
  command(session, '-gdb-set print elements 60');
  command(session, `${TOKENS.globals}-symbol-info-variables`);
  command(session, '-break-insert -f main');
  command(session, '-exec-run');
}

export function step(session: DebugSession, mode: keyof typeof STEP_COMMANDS) {
  session.stepRefused = false;
  command(session, STEP_TOKEN + STEP_COMMANDS[mode]);
}

/**
 * Asks for the variables where the program has paused; takeFrame has them once GDB has answered.
 * It answers in order and before a later step, so the values always belong to this pause.
 */
export function askVariables(session: DebugSession) {
  session.globalValues = [];
  command(session, `${TOKENS.depth}-stack-info-depth`);
  for (const name of session.globals) command(session, `${TOKENS.globalValue}-data-evaluate-expression ${name}`);
  command(session, `${TOKENS.locals}-stack-list-variables --all-values`);
}

/** The variables of the last pause, once. */
export function takeFrame(session: DebugSession) {
  const { frame } = session;
  session.frame = null;
  return frame;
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

/** What came in since the last call. */
export function takeOutput(session: DebugSession) {
  const { output, complaints } = session;
  session.output = '';
  session.complaints = '';
  return { output, complaints };
}

/** Counts a line without its end as output, such as `Enter x: ` while the program waits for the answer. */
export function releasePartial(session: DebugSession) {
  if (/^[\d^*=~&@(]/.test(session.partial)) return; // may be the start of a record
  session.output += session.partial;
  session.partial = '';
}

/** Whether the line the program is on reads the keyboard. */
export const isInputLine = (session: DebugSession, line: number | null) =>
  INPUT_CALL_RE.test(codeOnly(session.sourceLines[(line ?? 0) - 1] ?? ''));

// ---------------------------------------------------------------------------
// Reading MI records
// ---------------------------------------------------------------------------
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
const decodeMiString = (value: string) => value.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c);

/** How GDB's own records start (*stopped, =thread-created, ^done...). The program's output shares
 *  the stream, and lines such as `*****` or `a=b` belong to it. */
const RECORD = String.raw`(?:\d*\^(?:done|running|connected|error|exit)\b|\*(?:stopped|running)\b|=(?:thread|library|breakpoint|cmd-param|memory|record|traceframe|tsv)-[a-z-]+,)`;
const RECORD_AT_START = new RegExp(`^${RECORD}`);
const RECORD_INSIDE = new RegExp(`${RECORD}|[~&@]"`);
const PROMPT = '(gdb) ';
/** A longer line without an end is output of a loop that prints no newline. */
const MAX_PARTIAL_CHARS = 65_536;

function readLine(session: DebugSession, line: string, endsWithNewline: boolean) {
  const trimmed = line.trim();

  const stream = trimmed.match(/^(~|&|@)"((?:\\.|[^"\\])*)"$/);
  if (stream) {
    if (stream[1] === '@') session.output += decodeMiString(stream[2]);
    else if (stream[1] === '&') session.complaints += decodeMiString(stream[2]);
    return;
  }

  // Program output without a newline, then a GDB record on the same line.
  const inside = line.match(RECORD_INSIDE);
  if (inside?.index) {
    session.output += line.slice(0, inside.index);
    readLine(session, line.slice(inside.index), endsWithNewline);
    return;
  }

  if (!RECORD_AT_START.test(trimmed)) {
    session.output += endsWithNewline ? `${line}\n` : line;
  } else if (trimmed.startsWith(`${STEP_TOKEN}^error`)) {
    session.stepRefused = true;
  } else if (/^8\d\^/.test(trimmed)) {
    readAnswer(session, trimmed.slice(0, 2), trimmed.slice(2));
  } else if (trimmed.startsWith('*stopped')) {
    readStop(session, trimmed);
  }
}

const MI_STRING = String.raw`"((?:\\.|[^"\\])*)"`;
const VARIABLE_RE = new RegExp(String.raw`\{name=${MI_STRING}(,arg="1")?(?:,type=${MI_STRING})?(?:,value=${MI_STRING})?\}`, 'g');
const VALUE_RE = new RegExp(`value=${MI_STRING}`);
/** The global variables of one source file, in the answer to -symbol-info-variables. */
const FILE_SYMBOLS_RE = new RegExp(String.raw`\{filename=${MI_STRING},fullname=${MI_STRING},symbols=\[((?:\{(?:${MI_STRING}|[^"{}])*\},?)*)\]`, 'g');

/** GDB's answer to one of the questions about variables. */
function readAnswer(session: DebugSession, token: string, answer: string) {
  if (token === TOKENS.globals) {
    // The C library brings globals of its own: only those of the learner's file count.
    const own = [...answer.matchAll(FILE_SYMBOLS_RE)].find(([, file]) => /SeeC_Debug_Workspace\.c$/.test(file));
    session.globals = [...(own?.[3] ?? '').matchAll(new RegExp(`name=${MI_STRING}`, 'g'))].map(match => match[1]).slice(0, MAX_GLOBALS);
  } else if (token === TOKENS.depth) {
    session.depth = Number(answer.match(/depth="(\d+)"/)?.[1] ?? 1);
  } else if (token === TOKENS.globalValue) {
    const value = answer.match(VALUE_RE);
    session.globalValues.push(value ? decodeMiString(value[1]) : null);
  } else if (token === TOKENS.locals) {
    session.frame = { func: session.func, variables: [...readLocals(session, answer), ...readGlobals(session)] };
  }
}

const readGlobals = (session: DebugSession): DebugVariable[] => session.globals.flatMap((name, i) => {
  const value = session.globalValues[i];
  return value ? [{ name, value, global: true }] : [];
});

function readLocals(session: DebugSession, answer: string): DebugVariable[] {
  for (const depth of session.declared.keys()) if (depth > session.depth) session.declared.delete(depth); // calls that ended
  let known = session.declared.get(session.depth);
  if (known?.func !== session.func) {
    known = { func: session.func, names: new Set() };
    session.declared.set(session.depth, known);
  }
  const variables = new Map<string, DebugVariable>();
  for (const [, name, isArgument, , value] of answer.matchAll(VARIABLE_RE)) {
    if (variables.has(name)) continue; // one from an outer block, hidden by this one
    // GDB lists a block's variables from its start, with whatever was in memory before.
    if (isArgument || declaredBefore(session, name)) known.names.add(name);
    variables.set(name, { name, value: known.names.has(name) ? decodeMiString(value ?? '') : null });
  }
  return [...variables.values()];
}

/** Whether the current function names the variable on a line above the current one. */
function declaredBefore({ sourceLines, currentLine, func }: DebugSession, name: string): boolean {
  const word = new RegExp(`\\b${name}\\b`);
  const functionStart = new RegExp(`^\\S.*\\b${func}\\s*\\(`);
  for (let i = (currentLine ?? 1) - 2; i >= 0 && !functionStart.test(sourceLines[i]); i--) {
    if (word.test(codeOnly(sourceLines[i]))) return true;
  }
  return false;
}

function readStop(session: DebugSession, record: string) {
  const line = record.match(/line="(\d+)"/);
  if (line) {
    session.currentLine = Number(line[1]);
    session.func = record.match(/func="([^"]+)"/)?.[1] ?? session.func;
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

/** Reads the next part of GDB's stdout into the session. */
export function readGdb(session: DebugSession, text: string) {
  const lines = (session.partial + text.replace(/\r/g, '')).split('\n');
  session.partial = lines.pop()!;
  for (const line of lines) {
    if (!line.endsWith(PROMPT)) readLine(session, line, true);
    else if (line !== PROMPT) readLine(session, line.slice(0, -PROMPT.length), false);
  }
  if (session.partial.length > MAX_PARTIAL_CHARS) releasePartial(session);
}
