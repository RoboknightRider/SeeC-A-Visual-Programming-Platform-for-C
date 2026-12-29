import React from 'react';
import { ChevronLeft, Eraser, Keyboard, Terminal } from 'lucide-react';
import { clamp, trackDrag } from '../lib/drag';
import { cn } from '../lib/utils';

const DEFAULT_HEIGHT = 280;
const MIN_HEIGHT = 220;
const MAX_VIEWPORT_RATIO = 0.7;

const lineColor = (line: string) =>
  /Waiting for input at line/.test(line) ? 'text-amber-300 font-semibold' // the debugger's
    : line.startsWith('>') ? 'text-emerald-400 pl-2' : line.startsWith('!') ? 'text-red-400' : 'text-zinc-400';

interface TerminalPanelProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  lines: string[];
  onClear: () => void;
  hasError: boolean;
  onExplainError: () => void;
  onSubmitInput: (text: string) => void;
  /** The running program is stopped at a call that reads input. */
  waitingForInput: boolean;
  programRunning: boolean;
  /** False when nothing can read input: no program running, or the running one never reads input. */
  inputEnabled: boolean;
}

export const TerminalPanel = React.memo(({
  open, setOpen, lines, onClear, hasError, onExplainError, onSubmitInput, waitingForInput, programRunning, inputEnabled,
}: TerminalPanelProps) => {
  const [height, setHeight] = React.useState(DEFAULT_HEIGHT);
  const [isResizing, setIsResizing] = React.useState(false);
  const logRef = React.useRef<HTMLDivElement>(null);

  // Up to 2,000 lines. Neighbours of one colour are drawn as one block, and only when the log
  // changes: an element per line froze the page while a loop was printing.
  const logRows = React.useMemo(() => {
    const blocks: { color: string; lines: string[] }[] = [];
    for (const line of lines) {
      const color = lineColor(line);
      const last = blocks.at(-1);
      if (last?.color === color) last.lines.push(line);
      else blocks.push({ color, lines: [line] });
    }
    return blocks.map(({ color, lines: text }, i) => (
      <div key={i} className={`whitespace-pre-wrap break-all [overflow-wrap:anywhere] max-w-full leading-[1.65] ${color}`}>
        {text.join('\n')}
      </div>
    ));
  }, [lines]);

  const handleResizeStart = (event: React.PointerEvent) => {
    setIsResizing(true);
    trackDrag(event,
      (_dx, dy) => setHeight(clamp(height - dy, MIN_HEIGHT, Math.floor(window.innerHeight * MAX_VIEWPORT_RATIO))),
      () => setIsResizing(false));
  };

  React.useEffect(() => {
    // Scroll only the log container; a smooth scrollIntoView per output chunk queues
    // overlapping animations under fast output and can also scroll ancestor elements.
    const container = logRef.current;
    if (open && container) container.scrollTop = container.scrollHeight;
  }, [lines, open, waitingForInput]);

  return (
    <div
      data-tour="terminal"
      className={cn(
        "border-t border-zinc-800 bg-zinc-900/90 backdrop-blur-md flex flex-col w-full min-w-0",
        isResizing ? "transition-none" : "transition-all duration-300"
      )}
      style={{ height: open ? `${height}px` : '40px' }}
    >
      {open && (
        <div
          role="separator"
          aria-label="Resize terminal panel"
          onPointerDown={handleResizeStart}
          className="h-1 cursor-row-resize touch-none bg-zinc-800/70 hover:bg-emerald-500/40 transition-colors"
        />
      )}
      <div
        className="h-10 px-4 flex items-center justify-between cursor-pointer hover:bg-zinc-800/50"
        onClick={() => setOpen(!open)}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Terminal size={14} className="text-emerald-500" />
          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">Terminal Output</span>
        </div>
        <div className="flex items-center gap-4">
          {open && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              className="p-1.5 hover:bg-zinc-700 rounded text-zinc-500 hover:text-zinc-200 transition-colors flex items-center gap-1.5"
              title="Clear Terminal"
            >
              <Eraser size={12} />
              <span className="text-[9px] font-bold uppercase">Clear</span>
            </button>
          )}
          <span className="text-[10px] text-zinc-600">
            {lines.length} logs
          </span>
          <ChevronLeft className={open ? 'rotate-270' : 'rotate-90'} size={14} />
        </div>
      </div>
      {open && (
        <>
          <div
            ref={logRef}
            className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 font-mono text-[length:calc(var(--code-size)-2px)] text-zinc-300 bg-black/20"
          >
            {lines.length === 0 && <div className="text-zinc-600 italic">No output yet. Run or Debug the program to see results.</div>}
            {logRows}

            {/* 🤖 Action Button to open Chatbox with captured execution bugs */}
            {hasError && (
              <div className="mt-3">
                <button
                  onClick={onExplainError}
                  className="bg-purple-600 hover:bg-purple-500 text-white font-bold px-3 py-1.5 rounded text-[10px] uppercase tracking-wider transition-all flex items-center gap-2 shadow-lg"
                >
                  🤖 Explain
                </button>
              </div>
            )}
          </div>
          <InputBar
            onSubmit={onSubmitInput} waiting={waitingForInput} programRunning={programRunning} enabled={inputEnabled}
          />
        </>
      )}
    </div>
  );
});

/** Where the learner types what the program reads. Its text lives here, so typing redraws nothing else. */
function InputBar({ onSubmit, waiting, programRunning, enabled }: {
  onSubmit: (text: string) => void;
  waiting: boolean;
  programRunning: boolean;
  enabled: boolean;
}) {
  const [text, setText] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  // When the program stops for input, put the cursor in the input box (unless the learner is
  // typing somewhere else, e.g. the tutorial's own fields).
  React.useEffect(() => {
    if (!waiting) return;
    const active = document.activeElement;
    const busyElsewhere = active instanceof HTMLElement && active !== document.body && active.matches('input, textarea, select, [contenteditable="true"]');
    if (!busyElsewhere) inputRef.current?.focus({ preventScroll: true });
  }, [waiting]);

  const submit = () => {
    onSubmit(text);
    setText('');
  };

  return (
    <div className={cn(
      "border-t p-3 bg-zinc-950/95 flex items-center gap-2 transition-colors",
      waiting ? "border-amber-500/40" : "border-zinc-800"
    )}>
      {waiting && (
        <span
          role="status"
          aria-live="polite"
          className="flex shrink-0 items-center gap-1.5 rounded-md bg-amber-500/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-300"
        >
          <Keyboard size={12} className="animate-pulse" />
          Waiting for input
        </span>
      )}
      <input
        ref={inputRef}
        type="text"
        aria-label="Program input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && enabled) {
            e.preventDefault();
            submit();
          }
        }}
        disabled={!enabled}
        placeholder={waiting ? ''
          : enabled ? 'Program input'
          : programRunning ? "This program doesn't read input"
          : 'Program input (for programs that use scanf or fgets)'}
        className={cn(
          "min-w-0 flex-1 rounded-lg border bg-zinc-900 px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50",
          waiting ? "border-amber-500/60 ring-1 ring-amber-500/40 focus:ring-amber-500/60 placeholder:text-amber-200/60" : "border-zinc-800 focus:ring-emerald-500/50"
        )}
      />
      <button
        type="button"
        onClick={submit}
        disabled={!enabled}
        className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition-all disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-emerald-600"
      >
        Send
      </button>
    </div>
  );
}
