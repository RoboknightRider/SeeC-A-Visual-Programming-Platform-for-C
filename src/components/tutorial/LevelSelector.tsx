import React from 'react';
import { Award, CheckCircle2, Compass, Lock, Play, RotateCcw, Star, Trophy, Unlock, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { levelXp, type TutorialLevel } from '../../services/tutorApi';
import { CertificateDialog } from './Certificate';
import { useTutorial } from './TutorialContext';
import { SoundToggle } from './SoundToggle';
import { clearAllTutorChats } from './TutorTab';

const DIFFICULTY_CLASS: Record<TutorialLevel['difficulty'], string> = {
  beginner: 'text-emerald-400',
  intermediate: 'text-amber-400',
  advanced: 'text-rose-400',
};

/**
 * Groups levels by learning stage ("1 · Your first program", "4 · Loops"...), in teaching order, so
 * the list reads top to bottom in the order a beginner should play it. Levels are already sorted.
 */
function groupByStage(levels: TutorialLevel[]) {
  const groups = new Map<string, TutorialLevel[]>();
  for (const level of levels) {
    const stage = level.stage ?? level.category;
    groups.set(stage, [...(groups.get(stage) ?? []), level]);
  }
  return [...groups.entries()];
}

/** "3 · Making decisions" -> "Making decisions", for "... mastered". */
const stageName = (stage: string) => stage.replace(/^\d+\s*·\s*/, '');

/** Pick any node in the registry as a playable level. */
export function LevelSelector() {
  const {
    levels, progress, totalXp, allCompleted, activeLevel, selectorOpen, isUnlocked, lockReason,
    startLevel, closeLevelSelector, setUnlockAll, resetProgress, exitTutorial, startTour,
  } = useTutorial();
  const [message, setMessage] = React.useState<string | null>(null);
  const [certificateOpen, setCertificateOpen] = React.useState(false);
  const closeCertificate = React.useCallback(() => setCertificateOpen(false), []);
  const [confirmReset, setConfirmReset] = React.useState(false);

  React.useEffect(() => {
    if (!selectorOpen) { setMessage(null); setConfirmReset(false); return; }
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeLevelSelector(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectorOpen, closeLevelSelector]);

  const groups = React.useMemo(() => groupByStage(levels), [levels]);
  if (!selectorOpen) return null;

  const completedCount = levels.filter(l => progress.levels[l.id]?.completed).length;
  const maxXp = levels.reduce((sum, l) => sum + levelXp(l), 0);
  const percent = levels.length ? Math.round((completedCount / levels.length) * 100) : 0;

  const pick = (level: TutorialLevel) => {
    const reason = lockReason(level.id);
    if (reason) { setMessage(`${level.displayName} is locked. ${reason}.`); return; }
    if (!startLevel(level.id)) setMessage('Stop the running program first, then pick a level.');
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeLevelSelector(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="levels-title"
        className="seec-tutorial flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-2xl"
      >
        {/* Header + overall progress */}
        <header className="border-b border-zinc-800 p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="levels-title" className="text-lg font-bold">Tutorial levels</h2>
              <p className="mt-1 text-sm text-zinc-400">Each level teaches one part of C with SeeC's nodes. Pick one to play.</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <SoundToggle size={18} className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100" />
              <button
                type="button"
                onClick={closeLevelSelector}
                className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
                aria-label="Close level selector"
              >
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-400">
            <span><span className="text-base font-bold text-zinc-100">{completedCount}</span> / {levels.length} levels</span>
            <span><span className="text-base font-bold text-emerald-400">{totalXp}</span> / {maxXp} XP</span>
            <div className="h-2 min-w-[160px] flex-1 overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Tutorial progress">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
            </div>
            <span>{percent}%</span>
            <button
              type="button"
              onClick={() => setCertificateOpen(true)}
              disabled={!allCompleted}
              title={allCompleted ? 'Put your name on it and download it' : `Finish all ${levels.length} levels to get it`}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-400"
            >
              {allCompleted ? <Award size={13} /> : <Lock size={13} />} Certificate
            </button>
          </div>
          {message && <p role="alert" className="mt-3 text-xs text-amber-400">{message}</p>}
        </header>

        {/* Levels by learning stage, in teaching order */}
        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          <button
            type="button"
            onClick={() => { if (!startTour()) setMessage('Stop the running program first, then start Level 0.'); }}
            title="Take a look around the screen"
            className="group flex w-full items-center gap-3 rounded-xl border border-emerald-500 bg-emerald-500/10 p-3 text-left transition-colors hover:bg-zinc-800"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-sm font-bold text-emerald-400">0</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-semibold text-zinc-100"><Compass size={14} className="text-emerald-400" /> Meet SeeC</span>
              <span className="mt-0.5 block text-[11px] text-zinc-500">Start here: what each part of the screen does. About a minute.</span>
            </span>
            {progress.tourDone
              ? <CheckCircle2 size={18} className="shrink-0 text-emerald-400" aria-label="Completed" />
              : <Play size={16} className="shrink-0 text-zinc-500 group-hover:text-emerald-400" aria-label="Available" />}
          </button>
          {groups.map(([stage, categoryLevels]) => {
            const done = categoryLevels.filter(l => progress.levels[l.id]?.completed).length;
            const mastered = done === categoryLevels.length;
            return (
              <section key={stage} aria-label={`${stageName(stage)} levels`}>
                <h3 className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-zinc-500">
                  {stage}
                  <span className="font-medium normal-case tracking-normal">{done}/{categoryLevels.length}</span>
                  {mastered && (
                    <span className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] normal-case tracking-normal text-amber-400">
                      <Trophy size={11} /> {stageName(stage)} mastered
                    </span>
                  )}
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {categoryLevels.map(level => {
                    const record = progress.levels[level.id];
                    const unlocked = isUnlocked(level.id);
                    const isActive = activeLevel?.id === level.id;
                    const reason = lockReason(level.id);
                    return (
                      <button
                        key={level.id}
                        type="button"
                        onClick={() => pick(level)}
                        aria-disabled={!unlocked}
                        title={reason ?? `Play ${level.displayName}`}
                        className={cn(
                          'group flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                          isActive ? 'border-emerald-500 bg-emerald-500/10' : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700 hover:bg-zinc-800',
                          !unlocked && 'opacity-60',
                        )}
                      >
                        <span className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold',
                          record?.completed ? 'bg-emerald-500/20 text-emerald-400' : 'bg-zinc-800 text-zinc-400',
                        )}>
                          {level.levelIndex + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-zinc-100">{level.displayName}</span>
                            {record?.completed && record.hintsUsed === 0 && (
                              <Star size={12} className="shrink-0 fill-amber-400 text-amber-400" aria-label="Completed without hints" />
                            )}
                          </span>
                          <span className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
                            <span className={DIFFICULTY_CLASS[level.difficulty]}>{level.difficulty}</span>
                            <span>·</span>
                            <span>{level.tutorialSteps.length} steps</span>
                            <span>·</span>
                            {!record?.completed && progress.skipped?.includes(level.id) && <><span>skipped</span><span>·</span></>}
                            <span>{record?.completed ? `${Math.min(record.xp ?? 0, levelXp(level))}/${levelXp(level)}` : levelXp(level)} XP</span>
                          </span>
                        </span>
                        {record?.completed ? (
                          <CheckCircle2 size={18} className="shrink-0 text-emerald-400" aria-label="Completed" />
                        ) : unlocked ? (
                          <Play size={16} className="shrink-0 text-zinc-500 group-hover:text-emerald-400" aria-label="Available" />
                        ) : (
                          <Lock size={16} className="shrink-0 text-zinc-500" aria-label="Locked" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* Footer controls */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 p-4 text-xs">
          <label className="flex cursor-pointer items-center gap-2 text-zinc-400">
            <input
              type="checkbox"
              checked={progress.unlockAll}
              onChange={(event) => setUnlockAll(event.target.checked)}
              className="accent-emerald-500"
            />
            <Unlock size={13} />
            Unlock all levels
          </label>
          <div className="flex items-center gap-2">
            {activeLevel && (
              <button
                type="button"
                onClick={() => { exitTutorial(); closeLevelSelector(); }}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
              >
                Exit tutorial
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (!confirmReset) { setConfirmReset(true); return; }
                setConfirmReset(false);
                if (resetProgress()) clearAllTutorChats();
                else setMessage('Stop the running program first, then reset your progress.');
              }}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors',
                confirmReset ? 'bg-red-600 text-white hover:bg-red-500' : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100',
              )}
            >
              <RotateCcw size={13} />
              {confirmReset ? 'Click again to erase all progress' : 'Reset progress'}
            </button>
          </div>
        </footer>
      </section>
      {certificateOpen && <CertificateDialog onClose={closeCertificate} />}
    </div>
  );
}
