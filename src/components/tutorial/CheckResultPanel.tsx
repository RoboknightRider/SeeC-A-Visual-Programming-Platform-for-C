import { CheckCircle2, CircleAlert, ShieldCheck } from 'lucide-react';
import { cn } from '../../lib/utils';
import { neverRan } from './checkStep';
import type { CheckResult } from './types';

/** Result of Check Step / Run & check: verdict, plain-language errors, program and compiler output. */
export function CheckResultPanel({ result, expectedOutput }: { result: CheckResult; expectedOutput: string | null }) {
  const run = result.run;
  const failedToBuild = run && neverRan(run);
  return (
    <div
      role="status"
      className={cn(
        'space-y-1.5 rounded-md px-2 py-1.5 text-[11px]',
        result.passed ? 'bg-emerald-500/10' : 'bg-zinc-950',
      )}
    >
      <p className={cn('flex items-start gap-1.5 font-medium', result.passed ? 'text-emerald-400' : 'text-amber-400')}>
        {result.passed ? <CheckCircle2 size={12} className="mt-px shrink-0" /> : <CircleAlert size={12} className="mt-px shrink-0" />}
        <span>{run?.explanations.length ? (result.passed ? result.message : run.message.split(/(?<=\.) /)[0]) : result.message}</span>
      </p>
      {run && run.explanations.length > 0 && !result.passed && (
        <ul className="list-disc space-y-1 pl-5 text-zinc-300">
          {run.explanations.map(e => <li key={e}>{e}</li>)}
        </ul>
      )}
      {run && !failedToBuild && (
        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">Your program printed</p>
          <pre className="max-h-32 overflow-auto rounded-md bg-zinc-900 p-2 font-mono text-[11px] text-zinc-100">{run.stdout || '(no output)'}</pre>
          {run.stderr && <pre className="mt-1 max-h-24 overflow-auto rounded-md bg-zinc-900 p-2 font-mono text-[11px] text-amber-400">{run.stderr}</pre>}
          {run.ok && !result.passed && expectedOutput !== null && (
            <>
              <p className="mb-1 mt-2 text-[10px] font-bold uppercase tracking-wider text-zinc-500">Expected output</p>
              <pre className="max-h-24 overflow-auto rounded-md bg-zinc-900 p-2 font-mono text-[11px] text-emerald-300">{expectedOutput}</pre>
            </>
          )}
        </div>
      )}
      {run?.compile_output && (
        <details open={Boolean(failedToBuild)}>
          <summary className="cursor-pointer text-[10px] font-bold uppercase tracking-wider text-zinc-500">Compiler output</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-zinc-900 p-2 font-mono text-[11px] text-zinc-300">{run.compile_output}</pre>
        </details>
      )}
      <p className="flex items-center gap-1 text-[10px] text-zinc-500">
        <ShieldCheck size={11} />
        {result.source === 'server'
          ? `Checked by the tutor server${run ? ` in ${run.duration_ms} ms` : ''}`
          : result.source === 'canvas'
            ? 'Not run yet: fix the canvas first'
            : 'Checked in the browser (tutor server offline)'}
      </p>
    </div>
  );
}
