/**
 * Recognising nodes in C code: every node's `syntax` in the registry is a template such as
 * `if ({{condition}}) {`, and code belongs to the node whose template fits it best.
 */
import { NODE_REGISTRY, type NodeRegistryItem } from '../../components/Nodes';
import { isBalanced, matchingClose } from './scan';

interface SyntaxMatch {
  type: string;
  data: Record<string, string>;
}

/** A match at the start of longer code. */
interface HeaderMatch extends SyntaxMatch {
  consumed: number;
}

export const syntaxesOf = (item: NodeRegistryItem): string[] =>
  item.syntax === undefined ? [] : Array.isArray(item.syntax) ? item.syntax : [item.syntax];

const isHeaderSyntax = (syntax: string) => syntax.endsWith('{') || syntax.endsWith(':');

/** Keeps the best-scoring match; the first one wins a tie. */
function bestMatch<T extends SyntaxMatch>() {
  let best: T | null = null;
  let bestScore = -Infinity;
  return {
    offer(match: T, score: number) {
      if (score <= bestScore) return;
      best = match;
      bestScore = score;
    },
    result: () => best,
  };
}

/** The node a whole statement stands for. */
export function matchStatement(stmt: string): SyntaxMatch | null {
  const best = bestMatch<SyntaxMatch>();
  for (const [type, item] of Object.entries(NODE_REGISTRY)) {
    for (const [index, syntax] of syntaxesOf(item).entries()) {
      const matched = matchTemplate(stmt, syntax);
      if (!matched) continue;
      // Data a form implies without a placeholder (Array Access: write or read).
      const data = { ...item.syntaxData?.[index], ...matched } as Record<string, string>;
      if (isValidNodeMatch(type, data)) best.offer({ type, data }, scoreMatch(syntax, data) + scoreNodeSpecificity(type, data));
    }
  }
  return best.result();
}

/** The block (`while (...) {`) or label (`case 1:`) the code starts with. */
export function matchBlockStart(code: string): HeaderMatch | null {
  const best = bestMatch<HeaderMatch>();
  for (const [type, item] of Object.entries(NODE_REGISTRY)) {
    for (const syntax of syntaxesOf(item)) {
      const matched = isHeaderSyntax(syntax) ? matchTemplateStart(code, syntax) : null;
      if (matched && isValidNodeMatch(type, matched.data)) best.offer({ type, ...matched }, scoreMatch(syntax, matched.data));
    }
  }
  return best.result();
}

/**
 * The block header the code starts with, whether or not a `{` follows it. Without `includeTypes`,
 * nodes that can only follow another one (Else, Case) are left out.
 */
export function matchControlHeader(code: string, includeTypes?: string[]): HeaderMatch | null {
  const best = bestMatch<HeaderMatch>();
  const trimmed = code.trimStart();
  const leadingTrim = code.length - trimmed.length;

  for (const [type, item] of Object.entries(NODE_REGISTRY)) {
    // File-scope containers (Struct) always have braces: `struct S` is never a brace-less header.
    if (!item.body || item.hidePrevHandle) continue;
    if (includeTypes ? !includeTypes.includes(type) : item.strictPrev?.length) continue;

    for (const syntax of syntaxesOf(item)) {
      if (!isHeaderSyntax(syntax)) continue;
      const header = syntax.trim().replace(/^}\s*/, '').replace(/\s*\{$/, '');
      const matched = header ? matchTemplateStart(code, header) : null;
      if (!matched) continue;
      // A header ending in a keyword must end at a word boundary: `do` is not the start of `double`.
      if (/\w$/.test(header) && /^\w/.test(trimmed.slice(matched.consumed - leadingTrim))) continue;
      if (isValidNodeMatch(type, matched.data)) best.offer({ type, ...matched }, scoreMatch(header, matched.data));
    }
  }
  return best.result();
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
/** Matches a header (`if ({{condition}}) {`) at the start of the code. */
export function matchTemplateStart(str: string, template: string): { data: Record<string, string>, consumed: number } | null {
  const code = str.trimStart();
  const leadingTrim = str.length - code.length;

  // With parentheses, the header ends at the one that closes the first: `if (f(x) > 2)` must not
  // stop at f's, and `if (a) x(); if (b) {` is not one long condition.
  const lastParen = template.lastIndexOf(')');
  if (lastParen !== -1) {
    const open = code.indexOf('(');
    const close = open === -1 ? -1 : matchingClose(code, open);
    if (close === -1) return null;
    const ending = template.slice(lastParen + 1).trim(); // '{', ';' or nothing
    const rest = code.slice(close + 1);
    if (!rest.trimStart().startsWith(ending)) return null;
    const end = close + 1 + (ending ? rest.indexOf(ending) + ending.length : 0);
    const data = matchTemplate(code.slice(0, end), template);
    return data && { data, consumed: leadingTrim + end };
  }

  const { regex, keys } = prepareRegex(template, true);
  const match = code.match(regex);
  return match && { data: buildTemplateData(keys, match), consumed: leadingTrim + match[0].length };
}

function matchTemplate(str: string, template: string): Record<string, string> | null {
  const { regex, keys } = prepareRegex(template, false);
  const match = str.trim().match(regex);
  return match && buildTemplateData(keys, match);
}

function buildTemplateData(keys: string[], match: RegExpMatchArray): Record<string, string> {
  const data: Record<string, string> = {};
  keys.forEach((key, i) => {
    data[key] = (match[i + 1] || '').trim();
  });

  // Placeholders match lazily, so `static int f(...)` or `unsigned int x` split after the first word.
  // Move a declared name's extra leading words into its type to keep qualifiers and a valid name.
  if (data.varType !== undefined && /\s/.test(data.varName || '')) {
    const parts = data.varName.split(/\s+/);
    let name = parts.pop()!;
    while (parts.length && /^\*+$/.test(parts[parts.length - 1])) name = parts.pop() + name;
    if (parts.length) {
      data.varType = `${data.varType} ${parts.join(' ')}`;
      data.varName = name;
    }
  }
  return data;
}

// Templates are fixed per registry entry, so compiled patterns can be reused across statements.
const preparedRegexCache = new Map<string, { regex: RegExp; keys: string[] }>();

function prepareRegex(template: string, isStart: boolean) {
  const cacheKey = `${isStart ? 'start' : 'full'}:${template}`;
  let prepared = preparedRegexCache.get(cacheKey);
  if (!prepared) preparedRegexCache.set(cacheKey, prepared = buildRegex(template, isStart));
  return prepared;
}

function buildRegex(template: string, isStart: boolean) {
  let t = template.replace(/\s+/g, ' ').trim();
  
  const keys: string[] = [];
  t = t.replace(/\{\{(.*?)\}\}/g, (_, key) => {
    if (!keys.includes(key)) keys.push(key);
    return `__PH${keys.indexOf(key)}__`;
  });

  // Normalize spaces around punctuation delimiters so compact forms like if(x){ and }else{ match.
  // Run after placeholder extraction so braces in placeholders do not collapse semantic spaces.
  t = t.replace(/\s*([()\[\],;=:{}+\-*\/%<>!&|#])\s*/g, '$1');

  // 1. Escape all special regex characters
  let regexStr = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // 2. Replace delimiters (escaped or plain) with \s*DELIM\s*
  // Delimiters: ()[],;=:{}+-*/%<>!&|#
  const delimiters = /\\?([()\[\],;=:{}+\-*\/%<>!&|#])/g;
  regexStr = regexStr.replace(delimiters, '\\s*\\$1\\s*');

  // 3. Replace remaining literal spaces with \s+ to preserve required token boundaries.
  regexStr = regexStr.replace(/ /g, '\\s+');
  
  // 4. Restore placeholders
  //    A field takes quoted text whole, so the comma in printf("Hi, %d\n", x) doesn't end the
  //    format string. A type or name takes less, or long code would be tried in every possible split.
  //    A field that comes back (p = realloc(p, ...)) must have the same text again.
  const anyText = `((?:"(?:\\\\[\\s\\S]|[^"\\\\])*"|'(?:\\\\[\\s\\S]|[^'\\\\])*'|[^"'])+?)`;
  const seen = new Set<string>();
  regexStr = regexStr.replace(/__PH(\d+)__/g, (_, index) => {
    if (seen.has(index)) return `\\${Number(index) + 1}`;
    seen.add(index);
    const key = keys[Number(index)];
    if (key === 'varType') return '([\\w\\s*]+?)';
    return key === 'varName' ? anyText.replace(`[^"']`, `[^"'=;{}]`) : anyText;
  });

  // 5. Clean up multiple \s*
  regexStr = regexStr.replace(/(\\s\*)+/g, '\\s*');
  
  return { regex: new RegExp(isStart ? `^${regexStr}` : `^${regexStr}$`), keys };
}

function scoreMatch(template: string, data: Record<string, string>): number {
  const placeholderCount = (template.match(/\{\{.*?\}\}/g) || []).length;
  const literalWeight = template.replace(/\{\{.*?\}\}/g, '').replace(/\s+/g, '').length;
  const capturedChars = Object.values(data).reduce((acc, val) => acc + (val ? val.length : 0), 0);
  return literalWeight * 10 + capturedChars + placeholderCount * 3;
}

// ---------------------------------------------------------------------------
// Does the match make sense?
// ---------------------------------------------------------------------------
function isValidNodeMatch(type: string, data: Record<string, string>): boolean {
  const item = NODE_REGISTRY[type];
  if (item.matchGuard && !item.matchGuard(data)) return false;
  const fields = item.fields || [];
  const hasTypeSelector = fields.some((field) => field.type === 'type-selector');

  for (const [key, raw] of Object.entries(data)) {
    const value = String(raw || '').trim();
    if (!value) return false;
    // `grid[1][2]` must not give the index `1][2`, nor `f(a); g(b)` the argument `a); g(b`.
    if (!isBalanced(value)) return false;
    // `x == 3;` and `x <= 3;` are not assignments.
    if ((key === 'value' && value.startsWith('=')) || (key === 'varName' && /[<>!]$/.test(value))) return false;

    if (key.toLowerCase().includes('params') && !isLikelyParameterList(value)) {
      return false;
    }

    const field = fields.find((f) => f.key === key);
    if (!field) continue;

    if (field.type === 'type-selector' && !isLikelyTypeSelectorValue(value)) {
      return false;
    }

    if (key === 'operator' && !isLikelyCompoundAssignmentOperator(value)) {
      return false;
    }

    // For declaration-like nodes (those exposing a type selector), name fields should be plain
    // identifiers, optionally prefixed with `*` for pointers (`int *p`, `int *makeRange(...)`).
    if (hasTypeSelector && key.toLowerCase().includes('name') && !isLikelyIdentifier(value.replace(/^(\*\s*)+/, ''))) {
      return false;
    }
  }

  return true;
}

function isLikelyIdentifier(value: string): boolean {
  return /^[A-Za-z_]\w*$/.test(value.trim());
}

function isLikelyTypeSelectorValue(value: string): boolean {
  return /[A-Za-z_]/.test(value) && /^[A-Za-z0-9_\s*]+$/.test(value.trim());
}

function isLikelyParameterList(value: string): boolean {
  return !/[{};]/.test(value);
}

function isLikelyCompoundAssignmentOperator(value: string): boolean {
  return ['+', '-', '*', '/', '%'].includes(value.trim());
}

function scoreNodeSpecificity(type: string, data: Record<string, string>): number {
  const item = NODE_REGISTRY[type];
  const fields = item.fields || [];
  const hasTypeSelector = fields.some((field) => field.type === 'type-selector');
  let bonus = 0;

  for (const [key, raw] of Object.entries(data)) {
    const value = String(raw || '').trim();
    if (!value) continue;

    if (key.toLowerCase().includes('name')) {
      if (/\s/.test(value)) {
        bonus += hasTypeSelector ? 8 : -12;
      } else if (isLikelyIdentifier(value)) {
        bonus += 4;
      }
    }

    if (key.toLowerCase().includes('type') && hasTypeSelector && isLikelyTypeSelectorValue(value)) {
      bonus += 6;
    }
  }

  return bonus;
}
