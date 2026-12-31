import React from 'react';
import { Play, Search, Unplug } from 'lucide-react';

/** Run or Debug Mode was pressed while some nodes aren't connected. */
export interface LooseNodesQuestion {
  /** The nodes' names. */
  names: string[];
  /** What was pressed. */
  start: () => void;
}

interface LooseNodesDialogProps {
  question: LooseNodesQuestion | null;
  onClose: () => void;
  /** Shows where they are. */
  onCheck: () => void;
}

export function LooseNodesDialog({ question, onClose, onCheck }: LooseNodesDialogProps) {
  const checkRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!question) return;
    checkRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [question, onClose]);

  if (!question) return null;
  const { names, start } = question;
  const one = names.length === 1;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4"
      onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="loose-title"
        aria-describedby="loose-text"
        className="w-full max-w-xs rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100 shadow-2xl"
      >
        <h2 id="loose-title" className="flex items-center gap-2 text-base font-bold">
          <Unplug size={18} className="shrink-0 text-orange-400" />
          {one ? `${names[0]} is not connected` : `${names.length} nodes are not connected`}
        </h2>
        <p id="loose-text" className="mt-1.5 text-sm text-zinc-300">
          {one ? "It won't be part of your program." : "They won't be part of your program."}
        </p>
        <div className="mt-4 flex gap-2">
          <button
            ref={checkRef}
            type="button"
            onClick={() => { onClose(); onCheck(); }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white transition-colors hover:bg-emerald-500"
          >
            <Search size={14} /> Check
          </button>
          <button
            type="button"
            onClick={() => { onClose(); start(); }}
            className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-700 px-3 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <Play size={14} /> Run anyway
          </button>
        </div>
      </section>
    </div>
  );
}
