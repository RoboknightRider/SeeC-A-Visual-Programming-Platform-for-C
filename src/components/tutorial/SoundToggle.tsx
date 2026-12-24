import { Volume2, VolumeX } from 'lucide-react';
import { toggleSoundMuted, useSoundMuted } from '../../services/sounds';

/** Mutes or unmutes the tutorial's sound effects. The choice is remembered between visits. */
export function SoundToggle({ className, size = 13 }: { className?: string; size?: number }) {
  const muted = useSoundMuted();
  const label = muted ? 'Turn sound effects on' : 'Mute sound effects';
  return (
    <button type="button" onClick={toggleSoundMuted} title={label} aria-label={label} className={className}>
      {muted ? <VolumeX size={size} /> : <Volume2 size={size} />}
    </button>
  );
}
