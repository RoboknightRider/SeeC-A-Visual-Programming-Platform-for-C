/** Plain words for compiler errors and exit codes (same table as rag/compiler.py). */
import plainErrors from '../../../rag/plain_errors.json';

const PLAIN_ERRORS = plainErrors.rules.map(r => ({ re: new RegExp(r.pattern), text: r.explanation }));
const DIAGNOSTIC_RE = /:(\d+):\d+: (?:fatal )?(error|warning): (.*)$/gm;

/** Plain-language explanations for the first few GCC errors in `output` (warnings only if no errors). */
export function explainCompilerOutput(output: string, limit = 3): string[] {
  let diagnostics = [...output.matchAll(DIAGNOSTIC_RE)].map(m => ({ line: Number(m[1]), kind: m[2], text: m[3] }));
  if (!diagnostics.length) {
    diagnostics = output.split('\n').filter(l => l.includes('undefined reference')).map(text => ({ line: 0, kind: 'error', text }));
  }
  const errors = diagnostics.filter(d => d.kind === 'error');
  const explanations: string[] = [];
  for (const d of errors.length ? errors : diagnostics) {
    const rule = PLAIN_ERRORS.find(r => r.re.test(d.text));
    let text: string;
    if (rule) {
      const groups = (d.text.match(rule.re) ?? []).slice(1).filter((g): g is string => g !== undefined);
      text = rule.text.replace(/\{(\d+|line)\}/g, (_, k: string) => (k === 'line' ? String(d.line) : groups[Number(k)] ?? ''))
        .replace(/\}\}/g, '}').replace(/\{\{/g, '{');
    } else {
      text = d.line ? `Line ${d.line}: ${d.text}` : d.text;
    }
    if (!explanations.includes(text)) explanations.push(text);
    if (explanations.length >= limit) break;
  }
  return explanations;
}

// Windows crash codes.
const CRASH_CODES: Record<number, string> = {
  0xC0000005: "it read or wrote memory it doesn't own (for example a NULL or uninitialised pointer, or an array index past the end)",
  0xC00000FD: 'of a stack overflow (often recursion that never stops)',
  0xC0000094: 'of an integer division by zero',
};

/** Why the program crashed, to follow "because"; undefined when the exit code isn't a crash. */
export const crashReason = (code: number): string | undefined =>
  CRASH_CODES[code >>> 0]; // the runner may report the code as a negative number

/** Plain words for a non-zero exit code. */
export function explainExitCode(code: number | null): string {
  if (code === null) return 'The program stopped before it finished.';
  const crash = crashReason(code);
  if (crash) return `It compiled, but crashed while running because ${crash}.`;
  return `main finished with code ${code} instead of 0. In C, return 0 at the end of main means "everything went well"; any other number reports a problem. Check the Return node in main.`;
}
