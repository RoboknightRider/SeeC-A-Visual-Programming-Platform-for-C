/** Comments in C code being parsed: they become Comment nodes. */

const COMMENT_MARKER = (index: number) => `__seec_comment_${index}__;`;
export const COMMENT_MARKER_AT_START = /^__seec_comment_(\d+)__;/;

/** A #define may go on over several lines that end in a backslash. */
const IN_DIRECTIVE = /(?:^|\n)[ \t]*#(?:[^\n]*\\[ \t\r]*\n)*[^\n]*$/;

/** Text the parser kept as it is may still hold markers: writes them as comments again. */
export const restoreComments = (text: string, comments: string[]) =>
  text.replace(/__seec_comment_(\d+)__;(?:\n(?=\s*\n))?/g, (_, i) => `/* ${comments[Number(i)]} */`);

/**
 * Replaces each comment with a marker statement the parser turns into a Comment node, and returns
 * the comments' text. Only comments that stand where a statement could (alone on their line, or
 * after a ; { or } on it) are kept; one inside a statement (int x = /* five *\/ 5;) is dropped.
 * String and character literals are skipped, so "http://..." is not a comment.
 */
export function markComments(code: string): { code: string; comments: string[] } {
  const comments: string[] = [];
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < code.length && code[j] !== ch && code[j] !== '\n') j += code[j] === '\\' ? 2 : 1;
      out += code.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const line = ch === '/' && code[i + 1] === '/';
    const block = ch === '/' && code[i + 1] === '*';
    if (!line && !block) { out += ch; i++; continue; }
    const close = line ? code.indexOf('\n', i) : code.indexOf('*/', i + 2);
    const end = close === -1 ? code.length : line ? close : close + 2;
    const raw = line ? code.slice(i + 2, end) : code.slice(i + 2, Math.max(i + 2, end - 2));
    const text = raw.split('\n').map(l => l.replace(/^\s*\*?\s?/, '').trimEnd()).join(' ').trim();
    // Where the comment stands: the code before it on the same line must be empty or end a statement.
    const before = out.slice(out.lastIndexOf('\n') + 1).trim();
    // Nor may the statement still be going on from the line above (int x = a +).
    const goesOn = before === '' && !/(?:^|[;{}):\w>"])$/.test(out.trimEnd());
    const standsAlone = !goesOn && (before === '' || /[;{}]$/.test(before));
    if (standsAlone && text && !IN_DIRECTIVE.test(out)) {
      comments.push(text);
      out += `${COMMENT_MARKER(comments.length - 1)}\n`;
    } else {
      out += block ? ' ' : '';
    }
    i = end;
  }
  return { code: out, comments };
}
