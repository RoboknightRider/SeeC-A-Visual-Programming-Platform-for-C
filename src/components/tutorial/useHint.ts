import { useCallback, useEffect, useRef, useState } from 'react';
import { useStableCallback } from '../../hooks/useStableCallback';
import { fetchHint, type Hint, type LearnerContext, type TutorialLevel } from '../../services/tutorApi';
import { useTutorial } from './TutorialContext';
import { useTutorStatus } from './TutorMode';

/** The current step's hint; each time it's asked for, the tutor says a little more. */
export function useHint(level: TutorialLevel, getContext: () => LearnerContext) {
  const { stepIndex, lastAction, recordHintUsed } = useTutorial();
  const [status, refreshStatus] = useTutorStatus();
  const [hint, setHint] = useState<Hint | null>(null);
  const [loading, setLoading] = useState(false);
  const attemptsRef = useRef(0);
  /** Counts the steps shown, so a hint that arrives late isn't put under another step. */
  const visitRef = useRef(0);

  const reset = useCallback(() => {
    visitRef.current += 1;
    attemptsRef.current = 0;
    setHint(null);
    setLoading(false);
  }, []);
  useEffect(reset, [level.id, stepIndex, reset]);

  const ask = useStableCallback(async () => {
    if (loading) return;
    const visit = visitRef.current;
    setLoading(true);
    recordHintUsed();
    const next = await fetchHint({ level, stepIndex, attempts: attemptsRef.current, lastAction, ...getContext() });
    // Re-check only when the hint shows the mode changed (Online fell back to Local Offline) or the AI failed.
    if (next.notice || ((next.mode === 'cloud' || next.mode === 'local') && status?.mode !== next.mode)) void refreshStatus();
    if (visitRef.current !== visit) return;
    attemptsRef.current += 1;
    setHint(next);
    setLoading(false);
  });

  return { hint, loading, ask };
}
