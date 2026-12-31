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
