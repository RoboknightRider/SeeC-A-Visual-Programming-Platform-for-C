/** C source as text: telling code from "strings", 'characters' and comments. */
const LITERAL = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
const LITERAL_RE = new RegExp(LITERAL, 'g');
// Literals and comments in one pass: a // inside a string is no comment, a " inside a comment no string.
const LITERAL_OR_COMMENT_RE = new RegExp(String.raw`(${LITERAL})|\/\*[\s\S]*?\*\/|\/\/[^\n]*`, 'g');

export const replaceLiterals = (code: string, replacement: string) => code.replace(LITERAL_RE, () => replacement);
export const stripComments = (code: string) => code.replace(LITERAL_OR_COMMENT_RE, (_, literal?: string) => literal ?? ' ');

/** The code without comments and with every string and character emptied, to look for calls and keywords in. */
export const codeOnly = (code: string) => replaceLiterals(stripComments(code), '""');

/** Whether the program reads a typed value. (getchar is left out: it's also used just to pause.) */
export const readsTypedInput = (code: string) => /\b(scanf|fgets)\s*\(/.test(codeOnly(code));

/** Whether it starts as a C string does. */
export const isCString = (text: string) => text.trimStart().startsWith('"');

/**
 * What the learner typed, as a C string: Hello -> "Hello", and a quote missing at either end is
 * added. Text that has its quotes already, or no text, stays as it is.
 */
export function toCString(typed: string): string {
  if (!typed.trim()) return '';
  const quotes = typed.match(/\\.|"/g)?.filter(found => found === '"').length ?? 0;
  if (isCString(typed)) return quotes % 2 ? `${typed}"` : typed;
  if (quotes === 1 && /"\s*$/.test(typed)) return `"${typed}`; // only the first one is missing
  return `"${typed.replace(/\\.|"/g, found => (found === '"' ? '\\"' : found))}"`;
}
