import { Edge, Node } from '@xyflow/react';
import { NODE_REGISTRY } from '../components/Nodes';
import { codeOnly } from './cText';

// Field values are whatever the user typed into the node.
const readField = (node: Node, key: string) => String((node.data as Record<string, unknown>)[key] ?? '');

/** Which header declares each library function a SeeC program can call (by node or typed in a field). */
const LIBRARY_HEADERS: Record<string, string[]> = {
  'stdio.h': ['printf', 'scanf', 'fgets', 'puts', 'putchar', 'getchar', 'sprintf', 'snprintf', 'fprintf'],
  'stdlib.h': ['malloc', 'calloc', 'realloc', 'free', 'rand', 'srand', 'exit', 'abs', 'atoi', 'atof'],
  'string.h': ['strlen', 'strcpy', 'strncpy', 'strcat', 'strncat', 'strcmp', 'strncmp', 'strchr', 'strrchr', 'strstr', 'strtok', 'memcmp', 'strcspn', 'memset', 'memcpy'],
  'math.h': ['sqrt', 'pow', 'ceil', 'floor', 'fabs', 'round', 'sin', 'cos', 'tan', 'log', 'log10', 'exp', 'fmod'],
  'time.h': ['time', 'clock'],
  'ctype.h': ['toupper', 'tolower', 'isdigit', 'isalpha', 'isspace', 'isupper', 'islower', 'isalnum', 'ispunct'],
};

/** Marks an #include the generator wrote itself; the parser skips these lines (no Include node). */
export const AUTO_INCLUDE_NOTE = 'added by SeeC';

const NO_MAIN_NOTE = "// Add a 'Main' node";
/** Whether generated code can be compiled: there is some, and it has a main. */
export const isRunnable = (code: string) => Boolean(code.trim()) && !code.includes(NO_MAIN_NOTE);

/**
 * The #include lines the program needs but doesn't have: `#include <math.h> // added by SeeC for sqrt`.
 * The program's own functions (a Define Func called `pow`) don't count.
 */
function autoIncludes(code: string, ownFunctions: Set<string>): string {
  const included = new Set([...code.matchAll(/#\s*include\s*<([^>]+)>/g)].map(m => m[1].trim()));
  const bare = codeOnly(code);
  let lines = '';
  for (const [header, functions] of Object.entries(LIBRARY_HEADERS)) {
    if (included.has(header)) continue;
    const used = functions.filter(fn => !ownFunctions.has(fn) && new RegExp(`\\b${fn}\\s*\\(`).test(bare));
    if (used.length) lines += `#include <${header}> // ${AUTO_INCLUDE_NOTE} for ${used.join(', ')}\n`;
  }
  return lines;
}

/** The C code of a canvas. */
export const generateCCode = (nodes: Node[], edges: Edge[]) => generate(nodes, edges);

/** Goes around the code a node wrote, so its lines can be found (see nodeAtLine). */
type Mark = (node: Node, code: string) => string;
const NO_MARKS: Mark = (_, code) => code;

// Private-use characters: they never appear in a program, and no pattern here looks for them.
const MARK_START = '\uE000';
const MARK_END = '\uE001';
const FIRST_NODE_MARK = 0xE100;
const MARKS_RE = /\uE000[\uE100-\uF8FF]|\uE001/g;

/**
 * The node that wrote line `line` (from 1) of `code`; of nodes inside each other, the innermost.
 * Null when there is none, or when `code` isn't what these nodes generate (edited in the Code panel).
 */
export function nodeAtLine(nodes: Node[], edges: Edge[], code: string, line: number): string | null {
  const numbers = new Map(nodes.map((node, i) => [node.id, i]));
  const marked = generate(nodes, edges, (node, text) =>
    `${MARK_START}${String.fromCharCode(FIRST_NODE_MARK + numbers.get(node.id)!)}${text}${MARK_END}`);
  if (marked.replace(MARKS_RE, '') !== code) return null;

  const open: number[] = [];
  let found: number | null = null;
  let current = 1;
  for (let i = 0; i < marked.length && current <= line; i++) {
    const char = marked[i];
    if (char === MARK_START) open.push(marked.charCodeAt(++i) - FIRST_NODE_MARK);
    else if (char === MARK_END) open.pop();
    else if (char === '\n') current++;
    // The end of the line decides: "} else {" is the Else's, not the If's before it.
    else if (current === line && char.trim()) found = open.at(-1) ?? null;
  }
  return found === null ? null : nodes[found]?.id ?? null;
}

function generate(nodes: Node[], edges: Edge[], mark = NO_MARKS): string {
  const ownFunctions = new Set(nodes.filter(n => n.data.type === 'function-def').map(n => readField(n, 'varName').trim()));
  const program = generateProgram(nodes, edges, mark);
  const added = autoIncludes(program, ownFunctions);
  if (!added) return program;
  // After the learner's own includes, before #defines and code.
  const lines = program.split('\n');
  let at = 0;
  while (at < lines.length && /^\s*#\s*include\b/.test(lines[at])) at++;
  const head = lines.slice(0, at).join('\n');
  const rest = lines.slice(at).join('\n');
  return `${head ? `${head}\n` : ''}${added}${head || /^\s*#/.test(rest) ? '' : '\n'}${rest}`;
}

function generateProgram(nodes: Node[], edges: Edge[], mark: Mark): string {
  const ofType = (type: string) => nodes.filter(n => n.data.type === type);
  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const visited = new Set<string>();

  /** One node's own code (which includes its body). */
  const codeOf = (node: Node, indentLevel: number): string => NODE_REGISTRY[node.data.type as string]?.toCode({
    node, nodes, edges, visited, indentLevel, traverse, getFieldValue: key => readField(node, key),
  }) ?? '';

  /** The code of a chain of nodes, starting at `startId`. */
  function traverse(startId: string, indentLevel: number): string {
    let code = '';
    let id: string | undefined = startId;
    while (id !== undefined && !visited.has(id)) {
      visited.add(id);
      const node = nodeById.get(id);
      if (!node) break;
      code += mark(node, codeOf(node, indentLevel));
      id = edges.find(e => e.source === node.id && (e.sourceHandle === 'next' || !e.sourceHandle))?.target;
    }
    return code;
  }

  // 1. Preprocessor: includes first, then macro definitions (each group in canvas order)
  let code = [...ofType('include'), ...ofType('define')].map(n => codeOf(n, 0)).join('');
  if (code) code += '\n';

  // 2. Struct definitions, so globals, functions and main can all use them. One with a member of another
  // struct's type comes after that struct.
  const structs = ofType('struct').map(node => {
    visited.add(node.id);
    return { name: readField(node, 'varName').trim(), text: codeOf(node, 0) };
  });
  const written = new Set<(typeof structs)[number]>();
  const writeStruct = (struct: (typeof structs)[number]) => {
    if (written.has(struct)) return;
    written.add(struct);
    structs.filter(other => /^\w+$/.test(other.name) && new RegExp(`\\bstruct\\s+${other.name}\\s+\\w`).test(struct.text)).forEach(writeStruct);
    code += struct.text;
  };
  structs.forEach(writeStruct);

  // 3. Global declarations: everything chained from a Global Scope node is emitted at file
  // scope, before any function, so both functions and main can use it.
  let globals = '';
  for (const node of ofType('globals')) {
    const start = edges.find(e => e.source === node.id && e.sourceHandle === 'next');
    if (start) globals += traverse(start.target, 0);
  }

  // 4. Function definitions, with a declaration for the ones that need it.
  const functions = orderFunctions(
    ofType('function-def').map(node => ({ name: readField(node, 'varName').trim(), text: codeOf(node, 0), node })), globals, mark);
  globals += functions.declarations;
  if (globals) code += `${globals}\n`;
  code += functions.definitions;

  // 5. main
  const mainNode = nodes.find(n => n.data.type === 'main');
  if (!mainNode) return `${NO_MAIN_NOTE} to start generating code.\n${code}`;

  const start = edges.find(e => e.source === mainNode.id);
  const mainBody = start ? traverse(start.target, 1) : '';
  // Ensure main returns 0 if its own body has no return statement
  // (returns inside other function definitions must not suppress this).
  const ending = /\breturn\b/.test(codeOnly(mainBody)) ? '' : '    return 0;\n';
  return `${code}${mark(mainNode, `int main(${readField(mainNode, 'params')}) {\n${mainBody}${ending}}\n`)}`;
}

interface FunctionCode {
  name: string;
  text: string;
  node: Node;
}

/**
 * Puts each function after the ones it calls: C must see a function before it's used, whatever
 * order the nodes were placed in. Of two functions that call each other, the one written second is
 * declared first.
 */
function orderFunctions(functions: FunctionCode[], globals: string, mark: Mark): { declarations: string; definitions: string } {
  const callTo = (name: string, end = '') => new RegExp(`\\b${name.replace(/\W/g, '\\$&')}\\s*\\(${end}`);
  const started = new Set<FunctionCode>();
  const finished = new Set<FunctionCode>();
  let declarations = '';
  let definitions = '';

  const write = (fn: FunctionCode) => {
    if (started.has(fn)) return;
    started.add(fn);
    for (const other of functions) {
      if (other === fn || !other.name || !callTo(other.name).test(fn.text)) continue;
      // One the globals declare already (int isOdd(int n);) can stay where it is.
      if (callTo(other.name, '[^;{]*\\)\\s*;').test(globals + declarations)) continue;
      if (started.has(other) && !finished.has(other)) declarations += `${other.text.slice(0, other.text.indexOf(' {\n'))};\n`;
      else write(other);
    }
    definitions += mark(fn.node, fn.text);
    finished.add(fn);
  };
  functions.forEach(write);
  return { declarations, definitions };
}
