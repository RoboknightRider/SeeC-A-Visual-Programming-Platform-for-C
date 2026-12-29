/** The small notes above and below an AI answer, in the Tutor tab and in the Chat. */
import React from 'react';
import { BookOpen, CheckCircle2, Lightbulb, Loader2, WifiOff } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { NodeGuide } from '../../services/nodeGuide';
import type { CodeCheck, WebLookup } from '../../services/tutorApi';
import { Markdown } from '../Markdown';

export const MARKDOWN_CLASSES = cn(
  'chat-markdown prose prose-invert max-w-none text-xs leading-relaxed space-y-2 text-zinc-300',
  '[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-zinc-100 [&_h4]:font-semibold [&_h4]:text-zinc-200 [&_h5]:font-semibold',
  '[&_strong]:font-bold [&_strong]:text-zinc-100 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4',
  '[&_code]:bg-zinc-950 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:font-mono [&_code]:text-[11px]',
  '[&_pre]:bg-zinc-950 [&_pre]:p-2 [&_pre]:rounded-md [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:p-0',
);

/** "Generating response..." with a running seconds counter: the local model may take a while. */
export function GeneratingIndicator({ className, label = 'Generating response…' }: { className?: string; label?: string }) {
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p role="status" className={cn('flex items-center gap-2 text-xs text-zinc-400', className)}>
      <Loader2 size={12} className="animate-spin" /> {label}{seconds >= 3 ? ` ${seconds}s` : ''}
      {seconds >= 15 && <span className="text-[10px] text-zinc-500">(the local model can be slow on this device)</span>}
    </p>
  );
}

/** Whether the C code in a local answer was compiled, and what came of it. */
export function CodeCheckNote({ check, note }: { check?: CodeCheck | null; note?: string }) {
  if (!check) return null;
  if (check === 'failed') {
    return (
      <p role="alert" className="mt-1 text-[11px] leading-snug text-amber-400">
        Careful: the code in this answer has a mistake the tutor couldn't fix. {note}
      </p>
    );
  }
  return (
    <p className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-500">
      <CheckCircle2 size={10} />
      {check === 'ok' ? 'Code checked: it compiles' : 'The first version of this code had a mistake, so it was corrected and compiled'}
    </p>
  );
}

/** Above a local answer whose code is likely wrong. */
export function UnsureNote({ unsure, check }: { unsure?: boolean; check?: CodeCheck | null }) {
  if (!unsure) return null;
  return (
    <p role="alert" className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] leading-snug text-amber-300">
      {check === 'ok' || check === 'fixed'
        ? "This code compiles, but Offline AI isn't sure it does what you asked. Check what it prints, or ask Online AI."
        : "Offline AI isn't sure about the code in this answer, so it may be wrong. Run it to check, or ask Online AI."}
    </p>
  );
}

/** Above an answer about something SeeC has no node for (enums, files ...). */
export function NoNodeNote({ guide }: { guide?: NodeGuide | null }) {
  if (!guide?.missing.length) return null;
  return (
    <p className="mb-2 flex items-start gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 px-2 py-1.5 text-[11px] leading-snug text-sky-200">
      <Lightbulb size={12} className="mt-px shrink-0" />
      <span>SeeC has no node for <strong>{guide.missing.join(' and ')}</strong>, but I can teach you the concept.</span>
    </p>
  );
}

/** Under an answer: how to build its program with SeeC's nodes, worked out by SeeC's own parser. */
export function NodeGuideSteps({ guide, open = false, className }: { guide?: NodeGuide | null; open?: boolean; className?: string }) {
  if (!guide) return null;
  if (guide.missing.length) {
    return guide.program
      ? <p className="mt-2 text-[11px] opacity-80">To try this program, paste it into the Code panel and press Run.</p>
      : null;
  }
  return (
    <details open={open} className="mt-2 rounded-md border border-emerald-500/40 bg-zinc-950/60 px-2 py-1.5 text-zinc-100">
      <summary className="cursor-pointer select-none text-[11px] font-semibold text-emerald-400">
        Build it with SeeC nodes ({guide.steps.length} steps)
      </summary>
      <div className={cn('mt-1', className)}>
        <Markdown>{`**Nodes needed:** ${guide.needed.join(', ')}\n\n${guide.steps.join('\n')}`}</Markdown>
      </div>
    </details>
  );
}

/** A small line under a local answer from a guide card or the compiler, or written without internet.
 *  Web look-ups aren't mentioned. */
export function KnowledgeNote({ lookup }: { lookup?: WebLookup }) {
  const text = lookup === 'guide' ? "From SeeC's guide cards"
    : lookup === 'compiler' ? "From the compiler's own message"
    : lookup === 'offline' ? "Offline: answered from SeeC's lessons only"
    : null;
  if (!text) return null;
  return (
    <p className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-500">
      {lookup === 'offline' ? <WifiOff size={10} /> : <BookOpen size={10} />}
      {text}
    </p>
  );
}
