/**
 * C code -> nodes and edges, without any AI. The code is walked statement by statement;
 * parser/syntax.ts says which node each one is.
 */
import type { Edge, Node } from '@xyflow/react';
import { NODE_REGISTRY } from '../components/Nodes';
import { AUTO_INCLUDE_NOTE } from './codeGenerator';
import { layoutCodeLike } from './flowLayout';
import { COMMENT_MARKER_AT_START, markComments, restoreComments } from './parser/comments';
import { findAtTopLevel, findStatementEnd, isBalanced, matchingClose, scan } from './parser/scan';
import { matchBlockStart, matchControlHeader, matchStatement, matchTemplateStart, syntaxesOf } from './parser/syntax';

interface ParserState {
  nodes: Node[];
  edges: Edge[];
  /** Nodes are placed one under the other in source order; layoutCodeLike then lays them out. */
  currentY: number;
  nodeCount: number;
  /** Text of each comment markComments kept, by marker number. */
  comments: string[];
}

const GLOBALS_NODE_ID = 'globals';
const ROW_HEIGHT = 150;

/** An #include the generator added itself is not an Include node: it's written again on every generate. */
const AUTO_INCLUDE_LINE = new RegExp(`^[ \\t]*#\\s*include[^\\n]*//\\s*${AUTO_INCLUDE_NOTE}\\b[^\\n]*(\\n|$)`, 'gm');

export function parseCodeToNodes(code: string): { nodes: Node[], edges: Edge[] } {
  // Comments on their own line or after a statement become Comment nodes (a marker statement
  // here); comments inside a statement are dropped.
  const source = code.replace(/\r\n?/g, '\n').replace(AUTO_INCLUDE_LINE, '');
  const { code: withMarkers, comments } = markComments(source);
  const state: ParserState = { nodes: [], edges: [], currentY: 0, nodeCount: 0, comments };

  parseBlock(withMarkers, null, 'next', state);

  // A comment inside text kept as it is (an unusual block, an array's values) is written as a comment again.
  for (const { data } of state.nodes) {
    for (const [key, value] of Object.entries(data)) {
      if (typeof value === 'string') data[key] = restoreComments(value, comments);
    }
  }

  return layoutCodeLike(state.nodes, state.edges);
}

// ---------------------------------------------------------------------------
// Making nodes
// ---------------------------------------------------------------------------
const makeNode = (id: string, type: string, y: number, data: Record<string, unknown>): Node =>
  ({ id, type, position: { x: 250, y }, data: { label: NODE_REGISTRY[type].label, type, ...data } });

const makeEdge = (source: string, target: string, sourceHandle: string): Edge =>
  ({ id: `e-${source}-${target}`, source, target, sourceHandle, targetHandle: 'prev' });

/**
 * Field values for a node read from code. A field the code doesn't mention is EMPTY, not the
 * palette default: `void greet()` must not come back as `void greet(int a)` (Define Func's
 * default parameters), which would change the program and break every call to it.
 */
function parsedFieldData(type: string, data: Record<string, unknown>): Record<string, unknown> {
  const item = NODE_REGISTRY[type];
  const empty = Object.fromEntries((item.fields ?? []).filter(f => f.type === 'text').map(f => [f.key, '']));
  return { ...item.defaultData, ...empty, ...data };
}

/** Which node a statement is, and its fields. One no node understands is a Literal: raw code. */
function readStatement(stmt: string): { type: string; data: Record<string, unknown> } {
  const match = matchStatement(stmt) ?? matchStatement(`${stmt};`); // most templates end in a semicolon
  return match ? { type: match.type, data: parsedFieldData(match.type, match.data) } : { type: 'literal', data: { value: stmt } };
}

/** Where a node's body is connected. */
const bodyHandleOf = (type: string): 'body' | 'next' => NODE_REGISTRY[type].parserBodyHandle || 'body';

// ---------------------------------------------------------------------------
// Walking the code
// ---------------------------------------------------------------------------
/** Reads a block's statements into a chain below `parentId` (null = file scope). */
function parseBlock(block: string, parentId: string | null, parentHandle: string, state: ParserState) {
  let remaining = block.trim();
  let prevId = parentId;
  let prevHandle = parentHandle;
  let currentY = state.currentY + ROW_HEIGHT;

  // At file scope, includes/functions/main stand alone (they have no Prev handle) and every
  // other statement is a global declaration, chained under a single Global Scope node.
  const isFileScope = parentId === null;
  let globalTailId: string | null = null;
  /** A typedef, enum... has been read: kept as raw text, in its place. */
  let ownTypes = false;

  const connectToPrevious = (nodeId: string, type: string) => {
    if (isFileScope) {
      if (NODE_REGISTRY[type].hidePrevHandle) return;
      if (!globalTailId) {
        state.nodes.push(makeNode(GLOBALS_NODE_ID, 'globals', currentY, { ...NODE_REGISTRY.globals.defaultData }));
        globalTailId = GLOBALS_NODE_ID;
      }
      state.edges.push(makeEdge(globalTailId, nodeId, 'next'));
      globalTailId = nodeId;
    } else if (prevId) {
      state.edges.push(makeEdge(prevId, nodeId, prevHandle));
    }
  };

  /** Puts a node at the end of the chain. */
  const addNode = (id: string, type: string, data: Record<string, unknown>) => {
    state.nodes.push(makeNode(id, type, currentY, data));
    connectToPrevious(id, type);
    prevId = id;
    prevHandle = 'next';
  };

  const consume = (length: number) => { remaining = remaining.slice(length).trim(); };

  /** Else after If, Case after Case... */
  const readFollowers = (type: string) => {
    const followers = parseStrictFollowers(remaining, prevId!, currentY, state, type);
    if (followers) ({ currentY, prevId, remaining } = followers);
  };

  while (remaining.length > 0) {
    const nodeId = `node-${state.nodeCount++}`;

    // 1. A comment kept by markComments: a Comment node in the chain. Above main (file scope) it has
    // nowhere to go, so it's dropped there.
    const comment = remaining.match(COMMENT_MARKER_AT_START);
    if (comment) {
      if (!isFileScope) {
        addNode(nodeId, 'comment', { value: state.comments[Number(comment[1])] ?? '' });
        currentY += ROW_HEIGHT;
      }
      consume(comment[0].length);
      continue;
    }

    // 2. Preprocessor directives are line-based: read exactly one (possibly continued) line so a
    // directive can never swallow the code after it. #if ... #endif is kept whole as raw text, since
    // both branches would run without it. Other unsupported directives are skipped.
    if (remaining.startsWith('#')) {
      const conditional = consumeConditional(remaining);
      if (conditional) {
        addNode(nodeId, 'literal', { value: conditional });
        currentY += ROW_HEIGHT;
        consume(conditional.length);
        continue;
      }
      const directive = consumeDirectiveLine(remaining);
      const read = readDirective(directive.text);
      if (read) {
        if (read.type === 'literal') addNode(nodeId, read.type, read.data); // #include "my.h"
        else state.nodes.push(makeNode(nodeId, read.type, currentY, read.data)); // stands alone
        currentY += ROW_HEIGHT;
      }
      consume(directive.consumed);
      continue;
    }

    // 3. Blocks and labels (syntax ending with { or :)
    const found = matchBlockStart(remaining);
    // A Struct node stands alone above all code, so it can't be one written inside a function, after a type of
    // the program's own that it may use, or with variables declared right after its }.
    const block = found?.type === 'struct' && (!isFileScope || ownTypes
      || /^\s*[*A-Za-z_][^(;]*;/.test(remaining.slice(consumeBracedBlock(remaining, found.consumed).consumed))) ? null : found;
    if (block) {
      const { type } = block;
      const id = type === 'main' ? 'main' : nodeId;
      const { body, consumed } = isLabelSyntaxType(type)
        ? consumeLabelBody(remaining, block.consumed, type)
        : consumeBracedBlock(remaining, block.consumed);
      const tail = consumeTailSyntax(remaining.slice(consumed), type);

      let data: Record<string, string> = { ...block.data, ...tail?.data };
      // The Main node has no Parameters field, but a program that uses argc must keep them.
      if (type === 'main') data = data.params && data.params !== 'void' ? { params: data.params } : {};
      addNode(id, type, parsedFieldData(type, data));

      state.currentY = currentY;
      parseBlock(body, id, bodyHandleOf(type), state);
      currentY = Math.max(state.currentY + ROW_HEIGHT, currentY + 2 * ROW_HEIGHT);
      consume(consumed + (tail?.consumed ?? 0));
      readFollowers(type);
      continue;
    }

    // 4. Control structures WITHOUT braces (single statement body)
    const header = matchControlHeader(remaining);
    const bodyEnd = header ? statementEnd(remaining, header.consumed) : -1;
    if (header && bodyEnd !== -1) {
      const { type } = header;
      const tail = consumeTailSyntax(remaining.slice(bodyEnd), type);
      addNode(nodeId, type, parsedFieldData(type, { ...header.data, ...tail?.data }));

      state.currentY = currentY;
      parseBlock(remaining.slice(header.consumed, bodyEnd), nodeId, bodyHandleOf(type), state);
      currentY = Math.max(state.currentY, currentY + 2 * ROW_HEIGHT);
      consume(bodyEnd + (tail?.consumed ?? 0));
      readFollowers(type);
      continue;
    }

    // 5. A line whose `;` was forgotten: read it on its own, so it doesn't swallow the next statement.
    const unterminated = lineWithoutSemicolon(remaining);
    if (unterminated) {
      const { type, data } = readStatement(unterminated.statement);
      if (type !== 'literal' && !NODE_REGISTRY[type].body) {
        addNode(nodeId, type, data);
        currentY += ROW_HEIGHT;
        consume(unterminated.consumed);
        continue;
      }
    }

    const semicolon = findStatementEnd(remaining);
    if (/^(typedef|enum|union|struct)\b/.test(remaining)) ownTypes = true;

    // 6. A bare { block }, or one with a header no node understands (e.g. an unusual function signature), is kept whole as raw
    // text. Scanning to the next `;` instead would cut through its body and lose all code after it.
    const brace = scan(remaining, 0, (ch, _i, depth) => ch === '{' && depth === 1); // not one inside text or (...)
    const close = brace !== -1 && (semicolon === -1 || brace < semicolon) ? matchingClose(remaining, brace) : -1;
    // Not p = (struct Point){1, 2}; which goes on after its }.
    if (close !== -1 && /(^|\))$/.test(remaining.slice(0, brace).trimEnd()) && !/^\s*;/.test(remaining.slice(close + 1))) {
      const { consumed } = consumeBracedBlock(remaining, brace + 1);
      addNode(nodeId, 'literal', { value: remaining.slice(0, consumed).trim() });
      currentY += ROW_HEIGHT;
      consume(consumed);
      continue;
    }

    // 7. Any other statement. Code that never ends in a `;` (still being written) is kept as raw
    // text, not dropped.
    const end = semicolon === -1 ? remaining.length : semicolon;
    const statement = remaining.slice(0, end).trim();
    if (semicolon !== -1 || !/^[})\]\s]*$/.test(statement)) {
      const { type, data } = readStatement(statement);
      addNode(nodeId, type, data);
      currentY += ROW_HEIGHT;
    }
    consume(end + 1);
  }

  state.currentY = currentY;
}

/** Reads the nodes that may only follow the previous one (Else after If, Case after Case...). */
function parseStrictFollowers(
  remaining: string,
  prevId: string,
  currentY: number,
  state: ParserState,
  prevType: string,
): { currentY: number, prevId: string, remaining: string } | null {
  const followerTypes = getStrictFollowerTypes(prevType);
  const follower = followerTypes.length ? matchControlHeader(remaining, followerTypes) : null;
  if (!follower) return null;
  const { type } = follower;

  let body: string;
  let consumed: number;
  if (isLabelSyntaxType(type)) {
    ({ body, consumed } = consumeLabelBody(remaining, follower.consumed, type));
  } else {
    consumed = statementEnd(remaining, follower.consumed);
    if (consumed === -1) return null;
    body = remaining.slice(follower.consumed, consumed).trim();
    if (body.startsWith('{')) body = body.slice(1, -1).trim();
  }

  const nodeId = `node-${state.nodeCount++}`;
  state.nodes.push(makeNode(nodeId, type, currentY, parsedFieldData(type, follower.data)));
  state.edges.push(makeEdge(prevId, nodeId, 'next'));
  if (body) parseBlock(body, nodeId, bodyHandleOf(type), state);

  const next = {
    currentY: Math.max(state.currentY, currentY) + ROW_HEIGHT,
    prevId: nodeId,
    remaining: remaining.slice(consumed).trim(),
  };
  return parseStrictFollowers(next.remaining, nodeId, next.currentY, state, type) ?? next;
}

const getStrictFollowerTypes = (prevType: string): string[] =>
  Object.entries(NODE_REGISTRY).filter(([, item]) => item.strictPrev?.includes(prevType)).map(([type]) => type);

// ---------------------------------------------------------------------------
// Preprocessor lines
// ---------------------------------------------------------------------------
/** The text from an #if/#ifdef/#ifndef at the start up to its #endif; null when it isn't one or has no #endif. */
function consumeConditional(code: string): string | null {
  if (!/^#\s*if/.test(code)) return null;
  let depth = 0;
  for (const m of code.matchAll(/^[ \t]*#\s*(if|endif)[^\n]*/gm)) {
    depth += m[1] === 'if' ? 1 : -1;
    if (depth === 0) return code.slice(0, m.index + m[0].length).trimEnd();
  }
  return null;
}

// Reads one preprocessor line, joining backslash-continued lines.
function consumeDirectiveLine(remaining: string): { text: string, consumed: number } {
  let end = 0;
  while (true) {
    const newlineIdx = remaining.indexOf('\n', end);
    if (newlineIdx === -1) {
      end = remaining.length;
      break;
    }
    end = newlineIdx + 1;
    if (!remaining.substring(0, newlineIdx).trimEnd().endsWith('\\')) break;
  }
  return { text: remaining.substring(0, end).replace(/\\\s*\n/g, ' ').trim(), consumed: end };
}

/** `#include <...>` goes through the registry syntax; `#define NAME value` and
 *  `#define NAME(args) body` become Define nodes. Other directives return null. */
function readDirective(rawText: string): { type: string; data: Record<string, unknown> } | null {
  const text = rawText.trim();
  const define = text.match(/^#\s*define\s+([A-Za-z_]\w*(?:\([^)]*\))?)\s*([\s\S]*)$/);
  if (define) return { type: 'define', data: { macroName: define[1], value: define[2].trim() } };
  return /^#\s*include\b/.test(text) ? readStatement(text) : null;
}

// ---------------------------------------------------------------------------
// Where statements and blocks end
// ---------------------------------------------------------------------------
/** Where the one statement starting at `start` ends (a block, a whole if/else or loop, or up to its `;`); -1 = unfinished. */
function statementEnd(code: string, start: number): number {
  const at = start + code.slice(start).search(/\S|$/);
  const rest = code.slice(at);
  const marker = rest.match(COMMENT_MARKER_AT_START);
  if (marker) return statementEnd(code, at + marker[0].length);
  const closeOf = (open: number) => (open === -1 ? -1 : matchingClose(code, open));

  if (rest.startsWith('{')) {
    const close = closeOf(at);
    return close === -1 ? -1 : close + 1;
  }
  if (/^(if|for|while|switch)\b/.test(rest)) {
    const close = closeOf(code.indexOf('(', at));
    const end = close === -1 ? -1 : statementEnd(code, close + 1);
    const otherwise = end !== -1 && rest.startsWith('if') ? code.slice(end).match(/^\s*else\b/) : null;
    return otherwise ? statementEnd(code, end + otherwise[0].length) : end;
  }
  // do ... while (condition); ends at the `;` after its body.
  const from = /^do\b/.test(rest) ? statementEnd(code, at + 2) : at;
  const semicolon = from === -1 ? -1 : findStatementEnd(code.slice(from));
  return semicolon === -1 ? -1 : from + semicolon + 1;
}

/** The first line, when it reads as a whole statement that only lacks its `;`. */
function lineWithoutSemicolon(remaining: string): { statement: string, consumed: number } | null {
  const newline = remaining.indexOf('\n');
  const consumed = newline === -1 ? remaining.length : newline + 1;
  const line = remaining.slice(0, consumed).trim();
  // An operator or comma at the break means the statement goes on (int x = a +⏎ b;).
  const goesOn = /[+\-*/%=<>&|,?:.]$/.test(line) || /^\s*[+\-*/%=<>&|,?:."{[(]/.test(remaining.slice(consumed));
  return findStatementEnd(line) !== -1 || goesOn || !isBalanced(line) ? null : { statement: line, consumed };
}

/** The body of the block whose `{` is just before `startIdx`. An unclosed block runs to the end. */
function consumeBracedBlock(remaining: string, startIdx: number) {
  const close = matchingClose(remaining, remaining.lastIndexOf('{', startIdx - 1));
  const end = close === -1 ? remaining.length : close;
  return { body: remaining.substring(startIdx, end).trim(), consumed: Math.min(end + 1, remaining.length) };
}

/** What follows a block as part of it: the `while (...);` of a do-while. */
function consumeTailSyntax(code: string, type: string) {
  const { tailSyntax } = NODE_REGISTRY[type];
  return tailSyntax ? matchTemplateStart(code, tailSyntax) : null;
}

const isLabelSyntaxType = (type: string) => syntaxesOf(NODE_REGISTRY[type]).some(syntax => syntax.trim().endsWith(':'));

/** A label's body runs up to the next label of the same switch, or to the end. */
function consumeLabelBody(remaining: string, startIdx: number, currentType: string): { body: string, consumed: number } {
  const afterLabel = remaining.substring(startIdx);
  const nextLabelTypes = getStrictFollowerTypes(currentType).filter(isLabelSyntaxType);
  if (!nextLabelTypes.length) {
    return { body: afterLabel.trim(), consumed: remaining.length };
  }

  const nextOffset = findNextFollowerHeaderOffset(afterLabel, nextLabelTypes);
  if (nextOffset === -1) {
    return { body: afterLabel.trim(), consumed: remaining.length };
  }

  return {
    body: afterLabel.substring(0, nextOffset).trim(),
    consumed: startIdx + nextOffset
  };
}

function findNextFollowerHeaderOffset(code: string, followerTypes: string[]): number {
  // A label starts a line or follows a finished statement (case 1: x = 1; break; case 2: ...).
  return findAtTopLevel(code, (_, i) => /(^|[\n;}:])\s*$/.test(code.slice(Math.max(0, i - 80), i))
    && /\w/.test(code[i]) && matchControlHeader(code.substring(i), followerTypes) !== null);
}
