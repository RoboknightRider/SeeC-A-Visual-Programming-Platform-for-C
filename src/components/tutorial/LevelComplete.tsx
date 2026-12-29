import React from 'react';
import { Award, ChevronLeft, RotateCcw, Star, Trophy } from 'lucide-react';
import { levelXp, type TutorialLevel } from '../../services/tutorApi';
import { CertificateDialog } from './Certificate';
import { useTutorial } from './TutorialContext';

/** What the guide card shows once a level is finished. */
export function LevelComplete({ level }: { level: TutorialLevel }) {
  const [certificateOpen, setCertificateOpen] = React.useState(false);
  const closeCertificate = React.useCallback(() => setCertificateOpen(false), []);
  const { levels, allCompleted, earnedXp, hintsUsed, nextLevel, restartLevel, previousStep, exitTutorial } = useTutorial();
  const next = levels.find(l => l.levelIndex > level.levelIndex);
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-center">
      <div className="flex items-center justify-center gap-2">
        <Trophy className="h-5 w-5 text-amber-400" />
        <p className="text-sm font-bold">Level complete</p>
      </div>
      <p className="text-xs text-zinc-400">
        <span className="font-semibold text-emerald-400">{earnedXp}</span> of {levelXp(level)} XP
        {hintsUsed === 0 && <span className="ml-1.5 inline-flex items-center gap-1 text-amber-400"><Star size={10} className="fill-amber-400" /> no hints</span>}
      </p>
      {allCompleted && (
        <button
          type="button"
          onClick={() => setCertificateOpen(true)}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
        >
          <Award size={13} /> Get your certificate
        </button>
      )}
      {certificateOpen && <CertificateDialog onClose={closeCertificate} />}
      {next && (
        <button type="button" onClick={nextLevel} className="w-full rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500">
          Next: {next.displayName}
        </button>
      )}
      <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
        <button type="button" onClick={restartLevel} className="flex items-center gap-1 hover:text-zinc-100"><RotateCcw size={11} /> Replay</button>
        <button type="button" onClick={previousStep} className="flex items-center gap-1 hover:text-zinc-100"><ChevronLeft size={11} /> Last step</button>
        <button type="button" onClick={() => exitTutorial({ restoreCanvas: false })} className="hover:text-zinc-100">Keep this canvas</button>
        <button type="button" onClick={() => exitTutorial()} className="hover:text-zinc-100">Back to my canvas</button>
      </div>
    </div>
  );
}
