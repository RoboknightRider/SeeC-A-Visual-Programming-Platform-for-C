import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';
import type { RunReport, RunStage, TutorialLevel, TutorialStep } from '../../services/tutorApi';
import type { FlowSnapshot } from '../canvas/flowData';
import type { ReservedSpace } from '../canvas/useCanvasView';
import type { Wire } from './validation/stepRules';

/** The reserved space is what fitted nodes must stay clear of. */
export interface FlowLoadOptions extends ReservedSpace {
  /** Keep the nodes' saved positions (restoring a session) instead of re-running the auto layout. */
  keepPositions?: boolean;
}

/** Where the guide card sits horizontally in the canvas area (reported by TutorialOverlay). */
export interface GuideCardRect { left: number; right: number; containerWidth: number }

/** What the tutorial needs from the canvas; FlowCanvas implements it (FlowCanvasActions). */
export interface TutorialFlowActions {
  /** Replaces the canvas with nodes parsed from C code ('' = empty canvas). Null if editing is locked. */
  loadCode: (code: string, options?: FlowLoadOptions) => FlowSnapshot | null;
  replaceFlow: (nodes: Node[], edges: Edge[], options?: FlowLoadOptions) => FlowSnapshot | null;
  getFlow: () => FlowSnapshot;
  /** Smoothly brings these nodes into the middle of the canvas area the guide card leaves free. */
  focusNodes: (nodeIds: string[], options?: FlowLoadOptions) => void;
}

/** The terminal panel, registered by App: Run & check shows its stages and output there. */
export interface TerminalBridge {
  open: () => void;
  log: (kind: 'Status' | 'Error' | 'Outputs', text: string) => void;
  /** The top bar's Run (the app's own runner): used when the tutor server is offline. `stdin` is
   *  the step's Program input box, sent to the program when it starts. */
  run: (stdin?: string) => void;
}

interface LevelProgress { completed: boolean; xp: number; hintsUsed: number; completedAt?: string }
export interface ProgressStore { version: 1; levels: Record<string, LevelProgress>; unlockAll: boolean; /** Levels passed over with Skip level: not finished, but they no longer lock the ones after them. */ skipped?: string[]; /** Level 0, the look around the screen, was finished. */ tourDone?: boolean }

export type Feedback = { tone: 'info' | 'success' | 'warning'; text: string } | null;
/** A Run from the top bar (App.tsx). `errorText` = the compiler or runtime error shown in the terminal. */
export interface RunResult { exitCode: number | null; output: string; compileError: boolean; errorText?: string }

/** The outcome of the Check Step / Run & check buttons. */
export interface CheckResult {
  passed: boolean;
  message: string;
  /** 'server' = checked by the tutor server; 'browser' = the server was offline, checked here;
   *  'canvas' = stopped before checking, because something on the canvas must be fixed first. */
  source: 'server' | 'browser' | 'canvas';
  /** Execute steps checked by the server: compiler output, program output, plain-language errors. */
  run?: RunReport;
}

export interface TutorialState {
  levels: TutorialLevel[];
  progress: ProgressStore;
  totalXp: number;
  activeLevel: TutorialLevel | null;
  stepIndex: number;
  currentStep: TutorialStep | null;
  levelComplete: boolean;
  /** The current step can't be checked automatically, so the learner confirms it. */
  needsManualContinue: boolean;
  earnedXp: number;
  hintsUsed: number;
  feedback: Feedback;
  lastAction: string | null;
  /** CSS selector of the element to spotlight, with {{nodeId}} resolved (null = nothing to show). */
  targetSelector: string | null;
  /** In a connect step: the connection to draw next. `targetSelector` then matches both its ends. */
  targetWire: Wire | null;
  selectorOpen: boolean;
  /** The welcome card: open on the first visit and after a progress reset. */
  welcomeOpen: boolean;
  /** Level 0, the look around the screen, is showing. */
  tourOpen: boolean;
  isUnlocked: (levelId: string) => boolean;
  lockReason: (levelId: string) => string | null;
  /** Result of the last Check Step / Run & check for the current step. */
  lastCheck: CheckResult | null;
  /** First step not yet finished in this run; steps before it can be revisited with Back/Next. */
  furthestStep: number;
  checking: boolean;
  /** Run & check's progress: compiling, then running (null when not running). */
  runStage: RunStage | null;
  /** The most recent compiler or runtime error (from a check or the Run button), sent to the tutor. */
  lastError: string | null;
  /** Nodes the level doesn't use (see extraNodes): marked on the canvas; the step can't pass while they're there. */
  extraNodeIds: string[];
  extraNodesText: string | null;
}

/** Level 0's canvases: nothing, Main, Main and Printf without and with their wire. */
export type TourCanvas = 'empty' | 'main' | 'loose' | 'wired';

export interface TutorialActions {
  startLevel: (levelId: string) => boolean;
  /** Leaves the level and brings the learner's own canvas back. False while a program is running, unless it keeps this canvas. */
  exitTutorial: (options?: { restoreCanvas?: boolean }) => boolean;
  restartLevel: () => void;
  nextLevel: () => void;
  continueStep: () => void;
  /** Back one step (or from the level-complete screen to the last step) to replay or review it. */
  previousStep: () => void;
  /** Forward over a step already finished earlier in this run. */
  nextStep: () => void;
  /** On to the next level. This one stays unfinished. */
  skipLevel: () => void;
  /** Puts the canvas back the way it was when this step began. XP and finished levels are kept. */
  resetStep: () => void;
  registerTerminal: (terminal: TerminalBridge | null) => void;
  recordHintUsed: () => void;
  openLevelSelector: () => void;
  closeLevelSelector: () => void;
  setUnlockAll: (unlockAll: boolean) => void;
  /** Back to a first visit: no XP or finished levels, no level in progress, welcome card open. False while a program is running. */
  resetProgress: () => boolean;
  closeWelcome: () => void;
  /** Opens Level 0 with an empty canvas. False while a program is running. */
  startTour: () => boolean;
  /** Puts what a stop of Level 0 starts from on the canvas. False while a program is running. */
  setTourCanvas: (canvas: TourCanvas) => boolean;
  /** Closes it and brings the learner's own canvas back. False while a program is running. */
  closeTour: () => boolean;
  completeTour: () => void;
  reportRunResult: (result: RunResult) => void;
  reportGuideCardRect: (rect: GuideCardRect | null) => void;
  /** Brings these nodes into view, clear of the guide card (or of `reserved`). */
  showNodes: (nodeIds: string[], reserved?: ReservedSpace) => void;
  /** Checks the current step on the tutor server (execute steps compile and run `code`). */
  checkStep: (code: string, stdin?: string) => Promise<void>;
  /** Plain-text summary of the canvas for the tutor: nodes, their fields, connections. */
  describeCanvas: () => string;
}

export interface CanvasBridge {
  onNodesChange: (changes: NodeChange[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  onConnect: (connection: Connection) => void;
  onFlowChange: (nodes: Node[], edges: Edge[]) => void;
}
