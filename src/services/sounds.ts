/**
 * Tutorial sound effects, made on the fly with the Web Audio API.
 *
 * No audio files: every sound is a few short oscillator notes, so it works offline and adds
 * nothing to the bundle. The mute choice is saved in localStorage and shared with React through
 * `useSoundMuted` (useSyncExternalStore), so every toggle on screen stays in step.
 */
import { useSyncExternalStore } from 'react';

const MUTE_KEY = 'seec_sound_muted';
const listeners = new Set<() => void>();

let muted = readMuted();
let ctx: AudioContext | null = null;

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
}

export function isSoundMuted(): boolean { return muted; }

export function setSoundMuted(value: boolean): void {
  muted = value;
  try { localStorage.setItem(MUTE_KEY, value ? '1' : '0'); } catch { /* storage blocked: keep it for this visit */ }
  listeners.forEach(fn => fn());
  if (!value) play('unmute');
}

export function toggleSoundMuted(): void { setSoundMuted(!muted); }

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The mute state as React state; re-renders when any toggle changes it. */
export function useSoundMuted(): boolean {
  return useSyncExternalStore(subscribe, isSoundMuted, () => false);
}

/** The audio context, made on first use (browsers only allow it after a click or key press). */
function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx ??= new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

interface Note {
  /** Frequency in Hz. */
  freq: number;
  /** Start, in seconds after the sound begins. */
  at: number;
  /** Length in seconds. */
  dur: number;
  type?: OscillatorType;
  /** Peak volume, 0–1 (kept low: these play often). */
  gain?: number;
  /** Slide to this frequency over the note (a little "bloop"). */
  slideTo?: number;
}

function playNotes(notes: Note[]): void {
  const ac = audio();
  if (!ac) return;
  const start = ac.currentTime + 0.01;
  const master = ac.createGain();
  master.gain.value = 0.5;
  master.connect(ac.destination);
  for (const n of notes) {
    const osc = ac.createOscillator();
    const env = ac.createGain();
    const t0 = start + n.at;
    const t1 = t0 + n.dur;
    osc.type = n.type ?? 'triangle';
    osc.frequency.setValueAtTime(n.freq, t0);
    if (n.slideTo) osc.frequency.exponentialRampToValueAtTime(n.slideTo, t1);
    // Quick attack, smooth decay: no clicks at the start or end of a note.
    const peak = n.gain ?? 0.18;
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t1);
    osc.connect(env);
    env.connect(master);
    osc.start(t0);
    osc.stop(t1 + 0.02);
  }
}

// Note frequencies (Hz).
const C5 = 523.25, E5 = 659.25, G5 = 783.99, A5 = 880, C6 = 1046.5, E6 = 1318.5, G6 = 1568;

const SOUNDS = {
  /** A step passed: a quick two-note "ding-ding" going up. */
  step: (): Note[] => [
    { freq: E5, at: 0, dur: 0.12 },
    { freq: A5, at: 0.08, dur: 0.22 },
  ],
  /** A level finished: a rising arpeggio ending on a held chord. */
  level: (): Note[] => [
    { freq: C5, at: 0, dur: 0.14 },
    { freq: E5, at: 0.1, dur: 0.14 },
    { freq: G5, at: 0.2, dur: 0.14 },
    { freq: C6, at: 0.3, dur: 0.6, gain: 0.16 },
    { freq: E5, at: 0.3, dur: 0.6, gain: 0.08, type: 'sine' },
    { freq: G5, at: 0.3, dur: 0.6, gain: 0.08, type: 'sine' },
  ],
  /** A level finished with no hints: the fanfare plus a sparkle on top. */
  perfect: (): Note[] => [
    ...SOUNDS.level(),
    { freq: E6, at: 0.62, dur: 0.1, gain: 0.07, type: 'sine' },
    { freq: G6, at: 0.7, dur: 0.1, gain: 0.07, type: 'sine' },
    { freq: C6 * 2, at: 0.78, dur: 0.3, gain: 0.06, type: 'sine' },
  ],
  /** Sound switched back on: a soft "bloop" so the learner hears it works. */
  unmute: (): Note[] => [{ freq: G5, at: 0, dur: 0.12, type: 'sine', slideTo: C6, gain: 0.12 }],
} satisfies Record<string, () => Note[]>;

export type SoundName = keyof typeof SOUNDS;

/** Plays a tutorial sound unless muted. Never throws: sound is a bonus, not a requirement. */
export function play(name: SoundName): void {
  if (muted) return;
  try { playNotes(SOUNDS[name]()); } catch { /* no audio device or blocked: stay silent */ }
}
