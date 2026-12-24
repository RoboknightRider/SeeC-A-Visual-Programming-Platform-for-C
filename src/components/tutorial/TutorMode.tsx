/** Which AI answers the learner: shown as a badge, chosen with a switch. */
import React from 'react';
import { HardDrive, Wifi, WifiOff } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  getTutorPreference, refreshTutorStatus, setTutorPreference, subscribeTutorStatus, type TutorMode, type TutorPreference, type TutorStatus,
} from '../../services/tutorApi';

const MODE_META: Record<TutorMode, { icon: typeof Wifi; label: string; tone: string }> = {
  cloud: { icon: Wifi, label: 'Online mode · fast', tone: 'bg-emerald-500/15 text-emerald-400' },
  local: { icon: HardDrive, label: 'Local Offline Mode', tone: 'bg-zinc-800 text-zinc-300' },
  none: { icon: WifiOff, label: 'Written hints only', tone: 'bg-amber-500/15 text-amber-400' },
  'server-offline': { icon: WifiOff, label: 'Tutor server offline', tone: 'bg-amber-500/15 text-amber-400' },
};

/** Which AI is answering right now: Online mode or Local Offline Mode (on-device model). */
export function TutorModeBadge({ mode, compact = false }: { mode: TutorMode; compact?: boolean }) {
  const { icon: Icon, label, tone } = MODE_META[mode];
  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-full font-medium', tone, compact ? 'p-1' : 'px-2 py-0.5 text-[10px]')}
      title={compact ? `AI tutor: ${label}` : undefined}
      aria-label={compact ? `AI tutor: ${label}` : undefined}
    >
      <Icon size={compact ? 11 : 12} />
      {!compact && label}
    </span>
  );
}

/** The tutor's status from the one shared check (see subscribeTutorStatus), and a way to re-check now. */
export function useTutorStatus() {
  const [status, setStatus] = React.useState<TutorStatus | null>(null);
  React.useEffect(() => subscribeTutorStatus(setStatus), []);
  return [status, refreshTutorStatus] as const;
}

/** Online mode (with the local model as backup) or always the local model. */
export function TutorModeSwitch({ onChange }: { onChange: () => void }) {
  const [preference, setPreference] = React.useState<TutorPreference>(getTutorPreference);
  const choose = (next: TutorPreference) => {
    if (next === preference) return;
    setPreference(next);
    void setTutorPreference(next).then(onChange);
  };
  const options: { id: TutorPreference; label: string; icon: typeof Wifi; title: string }[] = [
    { id: 'auto', label: 'Online', icon: Wifi, title: 'Online mode: fast answers over the internet; the local model takes over if the connection drops' },
    { id: 'local', label: 'Local', icon: HardDrive, title: 'Local Offline Mode: the model on this computer answers; no internet needed' },
  ];
  return (
    <div role="radiogroup" aria-label="Tutor mode" className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
      {options.map(({ id, label, icon: Icon, title }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={preference === id}
          aria-label={id === 'auto' ? 'Online mode' : 'Local Offline Mode'}
          title={title}
          onClick={() => choose(id)}
          className={cn(
            'flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
            preference === id ? 'bg-emerald-600 text-white' : 'text-zinc-400 hover:text-zinc-200',
          )}
        >
          <Icon size={11} />
          {label}
        </button>
      ))}
    </div>
  );
}
