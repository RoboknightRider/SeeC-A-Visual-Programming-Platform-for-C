/** Finding places in C code. Brackets count only outside "strings" and 'characters'. */

/** Index just past the string or character literal that starts at `i`. */
function skipQuoted(code: string, i: number): number {
  let j = i + 1;
  while (j < code.length && code[j] !== code[i]) j += code[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, code.length);
}

/** The first character outside quotes that `accept` takes, given the bracket depth after it; -1 if none. */
export function scan(code: string, start: number, accept: (ch: string, i: number, depth: number) => boolean): number {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"' || ch === "'") { i = skipQuoted(code, i) - 1; continue; }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    if (accept(ch, i, depth)) return i;
  }
  return -1;
}

/** The bracket that closes the one at `open`; -1 when it's never closed. */
export const matchingClose = (code: string, open: number) => scan(code, open, (_ch, _i, depth) => depth === 0);
export const findAtTopLevel = (code: string, accept: (ch: string, i: number) => boolean) => scan(code, 0, (ch, i, depth) => depth <= 0 && accept(ch, i));
export const findStatementEnd = (code: string) => findAtTopLevel(code, ch => ch === ';');

/** Every bracket in the text is closed, and none closes before it opens. */
export function isBalanced(text: string): boolean {
  let last = 0;
  return scan(text, 0, (_ch, _i, depth) => { last = depth; return depth < 0; }) === -1 && last === 0;
}
