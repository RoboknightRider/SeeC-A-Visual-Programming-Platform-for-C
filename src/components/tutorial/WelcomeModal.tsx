import React from 'react';
import { Cpu, GraduationCap, MousePointerClick, Play, Sparkles, X } from 'lucide-react';
import { useTutorial } from './TutorialContext';

export const WELCOME_SEEN_KEY = 'seec_has_seen_welcome';

const hasSeenWelcome = () => {
  try { return localStorage.getItem(WELCOME_SEEN_KEY) === 'true'; } catch { return true; }
};
const markWelcomeSeen = () => {
  try { localStorage.setItem(WELCOME_SEEN_KEY, 'true'); } catch { /* blocked storage: show again next time */ }
};

const FEATURES = [
  { icon: MousePointerClick, title: 'Build with blocks', text: 'Drag nodes onto the canvas and connect them. SeeC writes the matching C code as you go.' },
  { icon: Play, title: 'Run it for real', text: 'Compile and run your program with one click and watch the output in the terminal.' },
  { icon: Sparkles, title: 'Learn by playing', text: 'Every node is a short level with step-by-step guidance and an AI tutor you can ask anytime.' },
];

/** First-visit onboarding. Shown once per browser (localStorage `seec_has_seen_welcome`). */
export function WelcomeModal() {
  const { levels, startLevel, openLevelSelector } = useTutorial();
  const [open, setOpen] = React.useState(() => !hasSeenWelcome());
  const [error, setError] = React.useState<string | null>(null);
  const startButtonRef = React.useRef<HTMLButtonElement>(null);

  const close = React.useCallback(() => {
    markWelcomeSeen();
    setOpen(false);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    startButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  if (!open) return null;

  const firstLevel = levels[0];
  const startTutorial = () => {
    if (firstLevel && startLevel(firstLevel.id)) close();
    else setError('Stop the running program first, then start the tutorial.');
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="seec-tutorial relative w-full max-w-lg rounded-2xl border border-zinc-700 bg-zinc-900 p-6 text-zinc-100 shadow-2xl"
      >
        <button
          type="button"
          onClick={close}
          className="absolute right-4 top-4 rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          aria-label="Close and skip the tutorial"
        >
          <X size={18} />
        </button>

        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/20">
            <Cpu className="h-6 w-6 text-emerald-400" />
          </div>
          <div>
            <h2 id="welcome-title" className="text-xl font-bold">Welcome to SeeC</h2>
            <p className="text-sm text-zinc-400">Learn C by building it, one node at a time.</p>
          </div>
        </div>

        <ul className="mb-6 space-y-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <p className="text-sm font-semibold text-zinc-100">{title}</p>
                <p className="text-xs leading-relaxed text-zinc-400">{text}</p>
              </div>
            </li>
          ))}
        </ul>

        <p className="mb-4 text-sm text-zinc-300">
          New to C? The tutorial starts with <span className="font-semibold text-emerald-400">{firstLevel?.displayName ?? 'the basics'}</span> and
          takes about two minutes per level. There are {levels.length} levels in all.
        </p>

        {error && <p role="alert" className="mb-3 text-xs text-amber-400">{error}</p>}

        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <button
            ref={startButtonRef}
            type="button"
            onClick={startTutorial}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-500"
          >
            <GraduationCap size={16} />
            Start Interactive Tutorial
          </button>
          <button
            type="button"
            onClick={close}
            className="flex-1 rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            Skip Tutorial
          </button>
        </div>
        <button
          type="button"
          onClick={() => { close(); openLevelSelector(); }}
          className="mt-3 w-full text-center text-xs text-zinc-400 underline-offset-2 hover:text-zinc-100 hover:underline"
        >
          Browse all levels instead
        </button>
      </section>
    </div>
  );
}
