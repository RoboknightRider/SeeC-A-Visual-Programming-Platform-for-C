/** What the tutorial keeps in the browser: finished levels, and the level in progress. */
import type { Edge, Node } from '@xyflow/react';
import { readJson, readText, writeJson, writeText } from '../../lib/storage';
import { getLevel, type TutorialLevel } from '../../services/tutorApi';
import type { FlowSnapshot } from '../canvas/flowData';
import type { ProgressStore } from './types';
import type { Baseline } from './validation';

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------
const PROGRESS_KEY = 'seec_tutorial_progress';
export const emptyProgress = (): ProgressStore => ({ version: 1, levels: {}, unlockAll: false });

export function loadProgress(): ProgressStore {
  const saved = readJson(PROGRESS_KEY);
  return saved?.version === 1 && saved.levels && typeof saved.levels === 'object'
    ? { version: 1, levels: saved.levels, unlockAll: Boolean(saved.unlockAll), tourDone: Boolean(saved.tourDone),
      skipped: Array.isArray(saved.skipped) ? saved.skipped : [] }
    : emptyProgress();
}

export const saveProgress = (progress: ProgressStore) => writeJson(PROGRESS_KEY, progress);

const WELCOME_SEEN_KEY = 'seec_has_seen_welcome';
/** Whether the welcome card was closed. With storage blocked it shows on every visit. */
export const hasSeenWelcome = () => readText(WELCOME_SEEN_KEY) === 'true';
export const saveWelcomeSeen = (seen: boolean) => writeText(WELCOME_SEEN_KEY, seen ? 'true' : null);

// ---------------------------------------------------------------------------
// In-progress level (survives a page refresh)
// ---------------------------------------------------------------------------
const SESSION_KEY = 'seec_tutorial_session';

/** One go at a level: where the learner is and what they earned. */
export interface LevelRun {
  levelId: string;
  stepIndex: number;
  earnedXp: number;
  hintsUsed: number;
  levelComplete: boolean;
  /** Steps that already paid their XP: a step pays once per run, however often it's replayed. */
  awardedSteps: number[];
  /** First step not finished yet; the ones before it can be revisited. */
  furthestStep: number;
}

export interface SavedSession extends LevelRun {
  version: 1;
  /** The canvas as it was: nodes and edges, without React Flow's runtime fields. */
  flow: FlowSnapshot;
  /** The learner's own canvas from before the tutorial, put back on exit. */
  sandbox?: FlowSnapshot;
  /** Where the current step started, so a drag done before the refresh still counts. */
  baseline: { typeCounts: Record<string, number>; fieldValues: Record<string, string>; nodeIds?: string[] };
  /** The level's step ids when saved: if the steps changed since (a step added), the indexes no longer fit. */
  stepIds?: string[];
}

const stepIdsOf = (level: TutorialLevel) => level.tutorialSteps.map((s, i) => s.stepId ?? String(i));

/** A flow without React Flow's runtime fields; the field values are copied. */
export const slimFlow = (flow: FlowSnapshot): FlowSnapshot => ({
  nodes: flow.nodes.map(({ id, type, position, data, sourcePosition, targetPosition }) =>
    ({ id, type, position: { ...position }, data: { ...data }, sourcePosition, targetPosition }) as Node),
  edges: flow.edges.map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle }) as Edge),
});

export function loadSession(): SavedSession | null {
  const saved = readJson(SESSION_KEY);
  const level = saved?.version === 1 ? getLevel(saved.levelId) : undefined;
  if (!level || !Array.isArray(saved.flow?.nodes) || !Array.isArray(saved.flow?.edges) || !saved.baseline) return null;
  if (!level.tutorialSteps[saved.stepIndex]) return null;
  // Saved before the level's steps changed (or by a version that didn't record them): its step
  // index may point at a different step now, so start the level fresh. XP and finished levels are kept.
  if (!Array.isArray(saved.stepIds) || saved.stepIds.join('|') !== stepIdsOf(level).join('|')) return null;
  const furthestStep = Math.max(saved.furthestStep ?? 0, saved.stepIndex);
  return { ...saved, furthestStep, awardedSteps: saved.awardedSteps ?? [] } as SavedSession;
}

export function saveSession(run: LevelRun, flow: FlowSnapshot, baseline: Baseline, sandbox: FlowSnapshot | null) {
  const level = getLevel(run.levelId);
  if (!level) return;
  const session: SavedSession = {
    version: 1,
    ...run,
    stepIds: stepIdsOf(level),
    flow: slimFlow(flow),
    ...(sandbox ? { sandbox: slimFlow(sandbox) } : {}),
    baseline: {
      typeCounts: Object.fromEntries(baseline.typeCounts),
      fieldValues: Object.fromEntries(baseline.fieldValues),
      ...(baseline.nodeIds ? { nodeIds: [...baseline.nodeIds] } : {}),
    },
  };
  writeJson(SESSION_KEY, session);
}

/** No level is in progress any more. */
export const clearSession = () => writeJson(SESSION_KEY, null);

export const savedBaseline = ({ baseline }: SavedSession): Baseline => ({
  typeCounts: new Map(Object.entries(baseline.typeCounts)),
  fieldValues: new Map(Object.entries(baseline.fieldValues)),
  nodeIds: Array.isArray(baseline.nodeIds) ? new Set(baseline.nodeIds) : undefined,
});
