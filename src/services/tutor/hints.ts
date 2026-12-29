import { getAISettings } from '../settings';
import { NO_TIMEOUT, isUnreachable, postJson } from './http';
import { requiredConnections, type TutorialLevel, type TutorialStep } from './levels';
import { TUTOR_OFFLINE_TEXT, getTutorPreference } from './status';

/** The learner's situation, sent with hints and chat so the tutor can see what they see. */
export interface LearnerContext {
  code: string;
  /** Plain-text summary of the nodes and connections on the canvas. */
  canvas: string;
  /** The last compile or run failure, if any. */
  compilerErrors: string;
}

export interface Hint {
  hint: string;
  source: 'ai' | 'static';
  /** Who wrote it: 'cloud' (Online mode), 'local' (on-device model) or 'written' (the step's own text). */
  mode?: 'cloud' | 'local' | 'written';
  /** Set when the AI couldn't answer, saying why (server offline, model out of memory, ...). */
  notice?: string;
}

/** What the tutor server accepts at most (LearnerContext in rag/rag_server.py); a longer request is refused. */
export const trimContext = ({ code, canvas, compilerErrors }: LearnerContext): LearnerContext => ({
  code: code.slice(0, 50_000), canvas: canvas.slice(0, 3000), compilerErrors: compilerErrors.slice(-3000),
});

/** A hint built from the step itself; mirrors static_hint() in rag/steps.py. */
export function staticHint(step: TutorialStep): string {
  if (step.hint) return step.hint;
  switch (step.stepType) {
    case 'connect':
      return requiredConnections(step)
        .map(c => `Drag from the ${c.fromHandle} handle of the ${c.fromNodeType} node to the ${c.toHandle} handle of the ${c.toNodeType} node.`)
        .join(' Then: ') || step.instructionText;
    case 'configure':
      return `Click into the ${step.fieldKey ?? 'highlighted'} box on the ${step.nodeType ? `${step.nodeType} node` : 'node'} and type the value from the instruction.`;
    case 'drag':
      return 'Find the highlighted node in the palette on the left and drag it onto the canvas.';
    case 'execute':
      return 'Press Run in the top bar, then read the terminal output at the bottom.';
  }
}

export async function fetchHint(args: LearnerContext & {
  level: TutorialLevel;
  stepIndex: number;
  attempts: number;
  lastAction?: string | null;
}): Promise<Hint> {
  const { level, stepIndex, attempts, lastAction } = args;
  try {
    return await postJson<Hint>('/api/tutor/hint', {
      levelId: level.id, stepIndex, attempts, lastAction: lastAction?.slice(0, 300) ?? null, ...trimContext(args),
      tutorMode: getTutorPreference(), settings: getAISettings(),
    }, NO_TIMEOUT);
  } catch (error) {
    const why = isUnreachable(error)
      ? TUTOR_OFFLINE_TEXT
      : `The tutor server had a problem (${error instanceof Error ? error.message : 'unknown error'})`;
    return { hint: staticHint(level.tutorialSteps[stepIndex]), source: 'static', mode: 'written', notice: `${why}, so this is the step's written hint.` };
  }
}
