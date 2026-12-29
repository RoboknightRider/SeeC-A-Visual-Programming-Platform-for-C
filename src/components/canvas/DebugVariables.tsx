import React from 'react';
import { cn } from '../../lib/utils';
import type { DebugFrame } from '../../shared/protocol';

/** The program's variables where the debugger has paused. The ones the last step changed stand out. */
export function DebugVariables({ frame }: { frame: DebugFrame }) {
  const [shown, setShown] = React.useState<{ frame: DebugFrame; before: DebugFrame | null }>({ frame, before: null });
  if (shown.frame !== frame) setShown({ frame, before: shown.frame });
  const before = shown.frame === frame ? shown.before : shown.frame;
  // In another function a variable with the same name is another variable.
  const old = new Map(before?.func === frame.func ? before.variables.map(v => [v.name, v.value]) : []);

  return (
    <section
      aria-label="Variables"
      data-tour="debug-variables"
      className="nowheel w-60 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-2xl"
    >
      <h3 className="border-b border-zinc-800 px-3 py-1.5 text-[11px] font-bold text-zinc-300">
        Variables in <span className="font-mono">{frame.func}</span>
      </h3>
      {frame.variables.length ? (
        <dl className="max-h-40 overflow-y-auto px-3 py-1.5 font-mono text-xs">
          {frame.variables.map(({ name, value, global }) => {
            const changed = old.has(name) && old.get(name) !== value;
            return (
              <div key={name} className={cn('-mx-1 flex gap-2 rounded px-1 py-0.5', changed && 'bg-emerald-500/20')}>
                <dt className="shrink-0 text-zinc-300">{name}{global && <span className="ml-1 font-sans text-[10px] text-zinc-500">global</span>}</dt>
                <dd className={cn('ml-auto min-w-0 break-all text-right', value === null ? 'font-sans italic text-zinc-500' : 'text-emerald-400')}>
                  {value ?? 'not set yet'}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : <p className="px-3 py-2 text-xs text-zinc-400">No variables here.</p>}
    </section>
  );
}
