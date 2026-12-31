/**
 * TutorialContext: the state of the gamified tutorial.
 *
 * Every node in the registry is a level (see tutorApi.getLevels). A level is a list of steps
 * (drag -> configure -> connect -> execute); each step is checked against the live canvas:
 *
 *   drag       a node of the step's palette type appears that wasn't there when the step began
 *   configure  a node with that field holds a value matching expectedValue (or any new value)
 *   connect    an edge exists from fromNodeType.fromHandle to toNodeType.toHandle
 *   execute    the next Run exits and its output matches expectedValue (or exits with code 0)
 *
 * The rules are in validation/, the Check and Run & check buttons in checkStep.ts.
 *
 * FlowCanvas reports through useTutorialCanvasBridge() (its onNodesChange / onEdgesChange /
 * onConnect callbacks and every regenerated flow); App reports run results. The bridge and the
 * actions are stable objects, so the canvas never re-renders because tutorial state changed.
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Connection, NodeChange } from '@xyflow/react';
import { useStableCallback } from '../../hooks/useStableCallback';
import { play } from '../../services/sounds';
import { draggedTypeOf, getLevel, requiredConnections, type RunStage } from '../../services/tutorApi';
import type { FlowSnapshot } from '../canvas/flowData';
import { checkError, judgeRun, problemBeforeRun, runError, runStepCheck, showRunInTerminal } from './checkStep';
import type { ReservedSpace } from '../canvas/useCanvasView';
import { reserveForCard } from './guideCardSpace';
import { clearSession, hasSeenWelcome, loadSession, saveSession, saveWelcomeSeen, slimFlow, type LevelRun } from './storage';
import type {
  CanvasBridge, CheckResult, Feedback, GuideCardRect, RunResult, TerminalBridge, TourCanvas, TutorialActions, TutorialFlowActions, TutorialState,
} from './types';
import { useTutorialProgress } from './useTutorialProgress';
import {
  canvasStepPassed, connectionFeedback, connectionLink, disconnectedReason, extraNodes, extraNodesMessage, isManualStep,
  levelNodeAllowance, lostSinceStart, missingNodeReason, nextWire, nodeLabel, nodesOfType, pickTargetNode, regressionReason, resolveSelector,
  summariseCanvas, takeBaseline, typeOf, type Baseline,
} from './validation';

const StateContext = createContext<TutorialState | null>(null);
const ActionsContext = createContext<TutorialActions | null>(null);
const BridgeContext = createContext<CanvasBridge | null>(null);

const ADVANCE_DELAY_MS = 700;
/** On the canvas during Level 0. */
const TOUR_CODE: Record<TourCanvas, string> = {
  empty: '',
  main: 'int main() {\n}\n',
  loose: 'int main() {\n    printf("Hello World");\n}\n', // its wire is taken away
  wired: 'int main() {\n    printf("Hello World");\n}\n',
};
const EMPTY_FLOW: FlowSnapshot = { nodes: [], edges: [] };

export function TutorialProvider({ getFlowActions, children }: {
  getFlowActions: () => TutorialFlowActions | null;
  children: React.ReactNode;
}) {
  const {
    levels, progress, totalXp, isUnlocked, lockReason, recordCompleted, recordSkipped, setUnlockAll, completeTour,
    resetProgress: clearProgress,
  } = useTutorialProgress();
  /** The level being played; null outside the tutorial. */
  const [run, setRun] = useState<LevelRun | null>(null);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(() => !hasSeenWelcome());
  const [tourOpen, setTourOpen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastCheck, setLastCheck] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [runStage, setRunStage] = useState<RunStage | null>(null);

  const activeLevel = (run && getLevel(run.levelId)) ?? null;
  const stepIndex = run?.stepIndex ?? 0;
  const levelComplete = run?.levelComplete ?? false;
  const currentStep = activeLevel && !levelComplete ? activeLevel.tutorialSteps[stepIndex] ?? null : null;
  const patchRun = (patch: Partial<LevelRun>) => setRun(prev => prev && { ...prev, ...patch });

  // ----- the canvas -----
  /** The latest canvas: the ref for checks that can't wait for a render, the state for what's drawn from it. */
  const flowRef = useRef<FlowSnapshot>(EMPTY_FLOW);
  const [flow, setFlow] = useState<FlowSnapshot>(EMPTY_FLOW);
  const updateFlow = (next: FlowSnapshot) => {
    flowRef.current = next;
    setFlow(next);
  };
  /** The canvas when the current step began: what the learner did since is read from the first, Reset step uses the second. */
  const baselineRef = useRef<Baseline>(takeBaseline(EMPTY_FLOW));
  const stepStartFlowRef = useRef<FlowSnapshot>(EMPTY_FLOW);
  /** The learner's own canvas from before the tutorial. */
  const sandboxRef = useRef<FlowSnapshot | null>(null);
  const guideCardRef = useRef<GuideCardRect | null>(null);
  const terminalRef = useRef<TerminalBridge | null>(null);

  /** True while the tutorial itself puts something on the canvas: that is no work of the learner's to check. */
  const swappingRef = useRef(false);
  const swapCanvas = (swap: (actions: TutorialFlowActions) => FlowSnapshot | null): FlowSnapshot | null => {
    const actions = getFlowActions();
    if (!actions) return null;
    swappingRef.current = true;
    try {
      const loaded = swap(actions);
      if (loaded) updateFlow(loaded);
      return loaded;
    } finally {
      swappingRef.current = false;
    }
  };

  /** Puts the learner's own canvas back. False (and nothing changes) while a running program locks the canvas. */
  const restoreOwnCanvas = () => {
    const own = sandboxRef.current;
    if (own && !swapCanvas(actions => actions.replaceFlow(own.nodes, own.edges))) return false;
    sandboxRef.current = null;
    return true;
  };

  // The same parser built the level's canvas, so its starter nodes match what loadCode placed.
  const allowance = useMemo(() => (activeLevel ? levelNodeAllowance(activeLevel) : null), [activeLevel]);
  /** Extra nodes on `canvas` (none outside a level or once it's complete). */
  const extrasOn = (canvas: FlowSnapshot) =>
    allowance && currentStep ? extraNodes(canvas, allowance, draggedTypeOf(currentStep)) : [];

  // ----- step progression -----
  const advanceTimerRef = useRef<number | null>(null);
  const cancelPendingAdvance = () => {
    if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
    advanceTimerRef.current = null;
  };
  useEffect(() => cancelPendingAdvance, []);

  /** From here on, only what the learner does next counts for the step. */
  const markStepStart = (canvas = flowRef.current) => {
    baselineRef.current = takeBaseline(canvas);
    stepStartFlowRef.current = slimFlow(canvas);
    setLastCheck(null);
  };

  const goToStep = (index: number, patch: Partial<LevelRun> = {}) => {
    markStepStart();
    patchRun({ stepIndex: index, levelComplete: false, ...patch });
  };

  /** Moves past the finished step. */
  const advance = useStableCallback(() => {
    if (!run || !activeLevel || !currentStep) return;
    const pays = !run.awardedSteps.includes(stepIndex);
    const patch = {
      earnedXp: run.earnedXp + (pays ? currentStep.xpReward ?? 10 : 0),
      awardedSteps: pays ? [...run.awardedSteps, stepIndex] : run.awardedSteps,
      furthestStep: Math.max(run.furthestStep, stepIndex + 1),
    };
    if (stepIndex + 1 < activeLevel.tutorialSteps.length) {
      goToStep(stepIndex + 1, patch);
      return;
    }
    patchRun({ ...patch, levelComplete: true });
    play(run.hintsUsed === 0 ? 'perfect' : 'level');
    recordCompleted(activeLevel.id, patch.earnedXp, run.hintsUsed);
  });

  /** The step chime, except on a level's last step: the level fanfare plays for that one. */
  const playStepSound = () => {
    if (activeLevel && stepIndex + 1 < activeLevel.tutorialSteps.length) play('step');
  };

  const passStep = (message = 'Nice work!') => {
    if (advanceTimerRef.current) return;
    setFeedback({ tone: 'success', text: message });
    playStepSound();
    // A short pause so the learner sees the success before the next instruction replaces it.
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      setFeedback(null);
      advance();
    }, ADVANCE_DELAY_MS);
  };

  /** The last warning about the canvas, so it can be taken back once the learner has fixed it. */
  const canvasWarningRef = useRef<string | null>(null);
  const warnAboutCanvas = (reason: string | null) => {
    const previous = canvasWarningRef.current;
    canvasWarningRef.current = reason;
    if (reason) setFeedback(prev => (prev?.text === reason ? prev : { tone: 'warning', text: reason }));
    else if (previous) setFeedback(prev => (prev?.text === previous ? null : prev));
  };

  /** Passes the step if the canvas shows it's done; otherwise says so when something is in the way. */
  const evaluateCanvas = useStableCallback(() => {
    const canvas = flowRef.current;
    // Extra nodes block the step; the card names them, so no feedback line here.
    if (!activeLevel || !currentStep || extrasOn(canvas).length) return;
    if (currentStep.stepType === 'execute') {
      // Run steps pass from the program's output, but say at once when earlier work was deleted.
      warnAboutCanvas(regressionReason(currentStep, activeLevel, canvas));
      return;
    }
    if (canvasStepPassed(currentStep, activeLevel, canvas, baselineRef.current)) {
      passStep();
      return;
    }
    // Unprompted, "there's no Printf node" only after the learner deleted one: at the start of a
    // step whose node isn't placed yet it would scold them before they've done anything.
    const missing = missingNodeReason(currentStep, activeLevel, canvas);
    warnAboutCanvas(missing
      ? (lostSinceStart(currentStep, activeLevel, canvas, baselineRef.current) ? missing : null)
      : disconnectedReason(currentStep, activeLevel, canvas) ?? regressionReason(currentStep, activeLevel, canvas));
  });

  // Re-check when a new step starts: the canvas may already satisfy it. Not for a step the learner
  // went back to: it would pass at once and jump forward. Those check on the next change instead.
  const levelId = run?.levelId;
  const reviewing = Boolean(run && run.stepIndex < run.furthestStep);
  useEffect(() => {
    if (levelId && !reviewing) evaluateCanvas();
    // `reviewing` is left out: finishing the step is no reason to check it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelId, stepIndex, evaluateCanvas]);

  // ----- levels -----
  const startLevel = useStableCallback((id: string) => {
    const level = getLevel(id);
    const ownCanvas = sandboxRef.current ?? getFlowActions()?.getFlow();
    if (!level || !ownCanvas) return false;
    const loaded = swapCanvas(actions => actions.loadCode(level.starterCode, reserveForCard(guideCardRef.current)));
    if (!loaded) return false; // a program is running, so the canvas is locked
    sandboxRef.current = slimFlow(ownCanvas);
    cancelPendingAdvance();
    setFeedback(null);
    setLastAction(null);
    setLastError(null);
    setSelectorOpen(false);
    setTourOpen(false);
    markStepStart();
    setRun({ levelId: level.id, stepIndex: 0, levelComplete: false, earnedXp: 0, hintsUsed: 0, awardedSteps: [], furthestStep: 0 });
    return true;
  });

  const warnRunning = (then: string) => setFeedback({ tone: 'warning', text: `Stop the running program first, then ${then}.` });
  /** Starts a level from the guide card, which says so when it can't. */
  const goToLevel = (id: string, action: string) => {
    if (startLevel(id)) return true;
    warnRunning(action);
    return false;
  };

  const exitTutorial = useStableCallback((options?: { restoreCanvas?: boolean }) => {
    if (options?.restoreCanvas === false) sandboxRef.current = null;
    else if (!restoreOwnCanvas()) {
      warnRunning('leave the level');
      return false;
    }
    cancelPendingAdvance();
    clearSession();
    setRun(null);
    setFeedback(null);
    return true;
  });

  const closeWelcome = useStableCallback(() => {
    saveWelcomeSeen(true);
    setWelcomeOpen(false);
  });

  const startTour = useStableCallback(() => {
    const ownCanvas = sandboxRef.current ?? getFlowActions()?.getFlow();
    if (!ownCanvas || !swapCanvas(actions => actions.loadCode(TOUR_CODE.empty))) return false;
    exitTutorial({ restoreCanvas: false });
    sandboxRef.current = slimFlow(ownCanvas);
    setSelectorOpen(false);
    setTourOpen(true);
    return true;
  });

  const setTourCanvas = useStableCallback((canvas: TourCanvas) => Boolean(swapCanvas(actions => {
    const loaded = actions.loadCode(TOUR_CODE[canvas]);
    return loaded && canvas === 'loose' ? actions.replaceFlow(loaded.nodes, []) : loaded;
  })));

  const closeTour = useStableCallback(() => {
    if (!restoreOwnCanvas()) return false;
    setTourOpen(false);
    return true;
  });

  const resetProgress = useStableCallback(() => {
    // The learner's own canvas goes back first: a running program locks it, and leaving anyway would lose it.
    if (!restoreOwnCanvas()) return false;
    exitTutorial({ restoreCanvas: false });
    clearProgress();
    saveWelcomeSeen(false);
    setSelectorOpen(false);
    setTourOpen(false); // the button can be pressed from Level 0 too
    setWelcomeOpen(true);
    return true;
  });

  const nextLevel = useStableCallback(() => {
    const next = activeLevel && levels.find(l => l.levelIndex > activeLevel.levelIndex);
    if (next) goToLevel(next.id, 'go to the next level');
  });

  const skipLevel = useStableCallback(() => {
    if (!activeLevel) return;
    const next = levels.find(l => l.levelIndex > activeLevel.levelIndex);
    // From the last level there is nothing to go on to, so the list shows what is left.
    if (next ? !goToLevel(next.id, 'skip the level') : !exitTutorial()) return;
    recordSkipped(activeLevel.id);
    if (!next) setSelectorOpen(true);
  });

  const restartLevel = useStableCallback(() => {
    if (activeLevel) goToLevel(activeLevel.id, 'replay the level');
  });

  /** Back one step (from the level-complete screen: back to the last step) to replay or review it. */
  const previousStep = useStableCallback(() => {
    if (!run) return;
    cancelPendingAdvance();
    setFeedback(null);
    if (levelComplete) goToStep(stepIndex);
    else if (stepIndex > 0) goToStep(stepIndex - 1);
  });

  /** Forward again over a step finished earlier (no XP: it was paid the first time). */
  const nextStep = useStableCallback(() => {
    if (!run || !activeLevel || levelComplete || stepIndex >= run.furthestStep) return;
    cancelPendingAdvance();
    setFeedback(null);
    if (stepIndex + 1 >= activeLevel.tutorialSteps.length) patchRun({ levelComplete: true });
    else goToStep(stepIndex + 1);
  });

  const continueStep = useStableCallback(() => {
    cancelPendingAdvance();
    setFeedback(null);
    playStepSound();
    advance();
  });

  /** Back to the canvas as it was when this step began; XP, finished steps and levels are kept. */
  const resetStep = useStableCallback(() => {
    if (!currentStep || !getFlowActions()) return;
    const { nodes, edges } = slimFlow(stepStartFlowRef.current); // a copy: React Flow gets its own objects
    // Laid out again: the saved positions can be from before the learner chose the other layout.
    const loaded = swapCanvas(actions => actions.replaceFlow(nodes, edges, reserveForCard(guideCardRef.current)));
    if (!loaded) {
      warnRunning('reset the step');
      return;
    }
    cancelPendingAdvance();
    setLastCheck(null);
    setLastAction('reset the step');
    setFeedback({ tone: 'info', text: 'The canvas is back to how it was when this step began.' });
  });

  // ----- running and checking -----
  const reportRunResult = useStableCallback((result: RunResult) => {
    if (!activeLevel) return;
    setLastError(runError(result)); // from any step, so hints and chat can explain it
    if (currentStep?.stepType !== 'execute') return;
    if (extrasOn(flowRef.current).length) return; // the card asks to remove them first
    const lost = regressionReason(currentStep, activeLevel, flowRef.current);
    if (lost) {
      warnAboutCanvas(lost);
      return;
    }
    const verdict = judgeRun(currentStep, result);
    if (verdict.error) setLastError(verdict.error);
    if (verdict.passed) passStep(verdict.message);
    else setFeedback({ tone: 'warning', text: verdict.message });
  });

  const checkingRef = useRef(false);
  /** Ends a check, unless the learner has moved on while it ran: a stale result must not advance anything. */
  const finishCheck = useStableCallback((result: CheckResult, checkedLevelId: string, checkedStep: number) => {
    if (!currentStep || run?.levelId !== checkedLevelId || stepIndex !== checkedStep) return;
    setLastCheck(result);
    if (result.run) setLastError(checkError(result.run, result.passed, currentStep));
    if (result.passed) passStep(result.message); // awards the step's XP and moves on
  });

  const checkStep = useStableCallback(async (code: string, stdin: string = '') => {
    if (!activeLevel || !currentStep || checkingRef.current) return;
    const execute = currentStep.stepType === 'execute';
    const terminal = terminalRef.current;
    const check = {
      level: activeLevel, step: currentStep, stepIndex, code, stdin, terminal,
      getFlow: () => flowRef.current, baseline: baselineRef.current, onStage: setRunStage,
    };
    // Stray nodes would only produce confusing compiler errors or a wrong pass: they go first.
    const problem = extrasOn(flowRef.current).length
      ? 'Remove the extra nodes marked in amber first, then check again.'
      : execute ? problemBeforeRun(check) : null;
    if (problem) {
      setLastCheck({ passed: false, source: 'canvas', message: problem });
      return;
    }

    checkingRef.current = true;
    setChecking(true);
    setLastCheck(null);
    if (execute) {
      setRunStage('compiling');
      terminal?.open();
    }
    const result = await runStepCheck(check);
    checkingRef.current = false;
    setChecking(false);
    setRunStage(null);
    if (terminal && result.run) showRunInTerminal(result.run, terminal);
    else if (execute && result.source === 'server') terminal?.log('Error', result.message);
    finishCheck(result, activeLevel.id, stepIndex);
  });

  // ----- saving and resuming the level in progress -----
  const resumedRef = useRef(false); // nothing is saved until a saved session had its chance to load
  const persistSession = useStableCallback(() => {
    if (!resumedRef.current || !run) return;
    saveSession(run, getFlowActions()?.getFlow() ?? flowRef.current, stepStartFlowRef.current, sandboxRef.current);
  });

  // Save shortly after anything changes, and once more as the page unloads (catches node moves).
  useEffect(() => {
    if (!run) return;
    const timer = window.setTimeout(persistSession, 400);
    return () => window.clearTimeout(timer);
  }, [run, flow, persistSession]);
  useEffect(() => {
    window.addEventListener('beforeunload', persistSession);
    return () => window.removeEventListener('beforeunload', persistSession);
  }, [persistSession]);

  /** Picks the saved level back up. False while the canvas isn't there yet. */
  const resumeSession = useStableCallback(() => {
    if (!getFlowActions()) return false;
    const session = loadSession();
    const loaded = session && swapCanvas(actions => actions.replaceFlow(session.flow.nodes, session.flow.edges,
      { ...reserveForCard(guideCardRef.current), keepPositions: true }));
    if (loaded) {
      const { levelId, stepIndex, levelComplete, earnedXp, hintsUsed, awardedSteps, furthestStep } = session;
      markStepStart(session.stepStart ?? loaded);
      sandboxRef.current = session.sandbox ?? null;
      setRun({ levelId, stepIndex, levelComplete, earnedXp, hintsUsed, awardedSteps, furthestStep });
      if (!levelComplete) setFeedback({ tone: 'info', text: 'Welcome back! You are where you left off.' });
    }
    return true;
  });
  useEffect(() => {
    if (resumedRef.current) return;
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      if (resumeSession() || ++tries >= 50) resumedRef.current = true;
      else timer = window.setTimeout(attempt, 100);
    };
    attempt();
    return () => window.clearTimeout(timer);
  }, [resumeSession]);

  // ----- what the canvas and the rest of the app call -----
  const showNodes = useStableCallback((ids: string[], reserved: ReservedSpace = activeLevel ? reserveForCard(guideCardRef.current) : {}) => {
    getFlowActions()?.focusNodes(ids, reserved);
  });

  const actions = useMemo<TutorialActions>(() => ({
    startLevel,
    exitTutorial,
    restartLevel,
    nextLevel,
    continueStep,
    previousStep,
    nextStep,
    skipLevel,
    resetStep,
    registerTerminal: terminal => { terminalRef.current = terminal; },
    recordHintUsed: () => setRun(prev => prev && { ...prev, hintsUsed: prev.hintsUsed + 1 }),
    openLevelSelector: () => setSelectorOpen(true),
    closeLevelSelector: () => setSelectorOpen(false),
    setUnlockAll,
    resetProgress,
    closeWelcome,
    startTour,
    setTourCanvas,
    closeTour,
    completeTour,
    reportRunResult,
    reportGuideCardRect: rect => { guideCardRef.current = rect; },
    showNodes,
    checkStep,
    describeCanvas: () => summariseCanvas(flowRef.current),
  }), [checkStep, closeTour, closeWelcome, completeTour, continueStep, exitTutorial, nextLevel, nextStep, previousStep, reportRunResult, resetProgress, resetStep, restartLevel, setTourCanvas, setUnlockAll, showNodes, skipLevel, startLevel, startTour]);

  const handleFlowChange = useStableCallback<Parameters<CanvasBridge['onFlowChange']>, void>((nodes, edges) => {
    updateFlow({ nodes, edges });
    if (!swappingRef.current) evaluateCanvas();
  });
  const handleNodesChange = useStableCallback((changes: NodeChange[]) => {
    if (!activeLevel) return;
    const removed = changes.filter(change => change.type === 'remove')
      .map(change => typeOf(flowRef.current.nodes.find(node => node.id === change.id)) ?? 'node');
    if (removed.length) setLastAction(`deleted ${removed.map(type => `a ${nodeLabel(type)} node`).join(', ')}`);
  });
  const handleConnect = useStableCallback((connection: Connection) => {
    if (!activeLevel) return;
    const made = connectionLink(connection, flowRef.current);
    setLastAction(`connected ${nodeLabel(made.fromNodeType)}.${made.fromHandle} to ${nodeLabel(made.toNodeType)}.${made.toHandle}`);
    const comment = currentStep && connectionFeedback(connection, currentStep, flowRef.current);
    if (comment) setFeedback(comment);
  });
  const bridge = useMemo<CanvasBridge>(() => ({
    onFlowChange: handleFlowChange,
    onNodesChange: handleNodesChange,
    onEdgesChange: changes => { if (changes.some(change => change.type === 'remove')) setLastAction('removed a connection'); },
    onConnect: handleConnect,
  }), [handleConnect, handleFlowChange, handleNodesChange]);

  // ----- derived state -----
  // The {{nodeId}} in a step's target follows the canvas.
  const wire = useMemo(() => nextWire(currentStep, activeLevel, flow), [currentStep, activeLevel, flow]);
  // The same object as long as it's the same connection, so moving a node doesn't restart the spotlight.
  const wireKey = wire && `${wire.from}, ${wire.to}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const targetWire = useMemo(() => wire, [wireKey]);
  const targetSelector = useMemo(() => wireKey ?? resolveSelector(currentStep, activeLevel, flow), [wireKey, currentStep, activeLevel, flow]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- extrasOn only reads these
  const extras = useMemo(() => extrasOn(flow), [allowance, currentStep, flow]);
  const extraNodesText = extraNodesMessage(extras, allowance);
  // The same array as long as the same nodes are extra.
  const extraKey = extras.map(node => node.id).join(',');
  const extraNodeIds = useMemo(() => (extraKey ? extraKey.split(',') : []), [extraKey]);

  // A new step: bring the node it's about into the area the guide card leaves free (for a connect
  // step, both ends of the wire). After a short pause, so nodes added by the last step are measured.
  useEffect(() => {
    if (!currentStep || !activeLevel || !/data-id=/.test(currentStep.targetSelector)) return;
    const timer = window.setTimeout(() => {
      const canvas = flowRef.current;
      const next = nextWire(currentStep, activeLevel, canvas);
      const nodes = next ? canvas.nodes.filter(node => node.id === next.fromId || node.id === next.toId) : currentStep.stepType === 'connect'
        ? requiredConnections(currentStep).flatMap(c => [c.fromNodeType, c.toNodeType]).map(type => nodesOfType(canvas, type).at(-1))
        : [pickTargetNode(currentStep, activeLevel, canvas)];
      const ids = [...new Set(nodes.flatMap(node => (node ? [node.id] : [])))];
      if (ids.length) getFlowActions()?.focusNodes(ids, reserveForCard(guideCardRef.current));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeLevel, currentStep, getFlowActions]);

  const earnedXp = run?.earnedXp ?? 0;
  const hintsUsed = run?.hintsUsed ?? 0;
  const furthestStep = run?.furthestStep ?? 0;
  const state = useMemo<TutorialState>(() => ({
    levels,
    progress,
    totalXp,
    activeLevel,
    stepIndex,
    currentStep,
    levelComplete,
    needsManualContinue: currentStep ? isManualStep(currentStep) : false,
    earnedXp,
    hintsUsed,
    feedback,
    lastAction,
    targetSelector,
    targetWire,
    selectorOpen,
    welcomeOpen,
    tourOpen,
    isUnlocked,
    lockReason,
    lastCheck,
    furthestStep,
    checking,
    runStage,
    lastError,
    extraNodeIds,
    extraNodesText,
  }), [activeLevel, checking, currentStep, earnedXp, extraNodeIds, extraNodesText, feedback, furthestStep, hintsUsed, isUnlocked, lastAction, lastCheck, lastError, levelComplete, levels, lockReason, progress, runStage, selectorOpen, stepIndex, targetSelector, targetWire, totalXp, tourOpen, welcomeOpen]);

  return (
    <ActionsContext.Provider value={actions}>
      <BridgeContext.Provider value={bridge}>
        <StateContext.Provider value={state}>{children}</StateContext.Provider>
      </BridgeContext.Provider>
    </ActionsContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------
export function useTutorial(): TutorialState & TutorialActions {
  const state = useContext(StateContext);
  const actions = useContext(ActionsContext);
  if (!state || !actions) throw new Error('useTutorial must be used inside <TutorialProvider>');
  return { ...state, ...actions };
}

/** Stable actions only; components using this don't re-render on tutorial progress. */
export function useTutorialActions(): TutorialActions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error('useTutorialActions must be used inside <TutorialProvider>');
  return actions;
}

/** For FlowCanvas: null outside a provider, so the canvas also works without the tutorial. */
export const useTutorialCanvasBridge = () => useContext(BridgeContext);
