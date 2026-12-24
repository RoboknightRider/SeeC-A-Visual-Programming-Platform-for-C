import { useCallback, useEffect, useMemo, useState } from 'react';
import { getLevel, getLevels, levelXp } from '../../services/tutorApi';
import { emptyProgress, loadProgress, saveProgress } from './storage';
import type { ProgressStore } from './types';

/** Which levels are finished, what they earned, and which ones that unlocks. */
export function useTutorialProgress() {
  const levels = useMemo(() => getLevels(), []);
  const [progress, setProgress] = useState<ProgressStore>(loadProgress);
  useEffect(() => saveProgress(progress), [progress]);

  const isUnlocked = useCallback((levelId: string) => {
    const level = getLevel(levelId);
    if (!level) return false;
    if (progress.unlockAll || progress.levels[levelId]?.completed) return true;
    return level.prerequisites.every(id => progress.levels[id]?.completed);
  }, [progress]);

  const lockReason = useCallback((levelId: string) => {
    if (isUnlocked(levelId)) return null;
    const missing = getLevel(levelId)?.prerequisites.filter(id => !progress.levels[id]?.completed) ?? [];
    return missing.length ? `Finish ${missing.map(id => getLevel(id)?.displayName ?? id).join(' and ')} first` : null;
  }, [isUnlocked, progress]);

  // Only today's levels count, each capped at what it is worth now: saved progress can hold a level
  // that was merged into another (Case into Switch) or XP from when a level had more steps.
  const totalXp = useMemo(() => levels.reduce((sum, level) =>
    sum + Math.min(progress.levels[level.id]?.xp ?? 0, levelXp(level)), 0), [levels, progress]);

  const recordCompleted = useCallback((levelId: string, xp: number, hintsUsed: number) => setProgress(prev => {
    const before = prev.levels[levelId];
    const record = {
      completed: true,
      xp: Math.max(before?.xp ?? 0, xp),
      // Keep the best (fewest-hints) run so the "No hints" badge isn't lost on a replay.
      hintsUsed: before?.completed ? Math.min(before.hintsUsed, hintsUsed) : hintsUsed,
      completedAt: before?.completedAt ?? new Date().toISOString(),
    };
    return { ...prev, levels: { ...prev.levels, [levelId]: record } };
  }), []);
  const setUnlockAll = useCallback((unlockAll: boolean) => setProgress(prev => ({ ...prev, unlockAll })), []);
  const resetProgress = useCallback(() => setProgress(emptyProgress()), []);

  return { levels, progress, totalXp, isUnlocked, lockReason, recordCompleted, setUnlockAll, resetProgress };
}
