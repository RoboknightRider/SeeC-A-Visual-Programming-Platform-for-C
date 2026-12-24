/** Checking a step on the tutor server (POST /api/validate-step). */
import { TutorApiError, isNdjson, ndjsonEvents, postForEvents, postJson } from './http';
import type { StepType, TutorialLevel } from './levels';

export interface RunReport {
  ok: boolean;
  stage: 'policy' | 'compile' | 'run' | 'timeout' | 'output-limit' | 'done' | 'unavailable';
  message: string;
  compile_output: string;
  stdout: string;
  stderr: string;
  exit_code: number | null;
  duration_ms: number;
  /** Plain-language explanations of the compiler errors. */
  explanations: string[];
}

export interface StepValidation {
  stepType: StepType;
  passed: boolean;
  message: string;
  /** Present for execute steps: the sandboxed compile-and-run result. */
  run?: RunReport;
}

export type RunStage = 'compiling' | 'running';

/**
 * Checks a step on the tutor server. Execute steps compile and run `code` in the sandbox
 * (rag/compiler.py); other steps send what the canvas shows. Throws TutorApiError when the
 * tutor server isn't running, so callers can fall back to the in-browser checks.
 */
export async function validateStep(args: {
  level: TutorialLevel;
  stepIndex: number;
  code?: string;
  stdin?: string;
  fieldValue?: string;
  /** Multi-field configure steps: every required field of the node being checked. */
  fieldValues?: Record<string, string>;
  /** configure: whether the node checked is connected into the program (below Main or another root). */
  nodeConnected?: boolean;
  edges?: { fromType: string; fromHandle: string; toType: string; toHandle: string }[];
  addedNodeTypes?: string[];
  /** execute: called as the server starts compiling, then running (the UI shows each stage). */
  onStage?: (stage: RunStage) => void;
}): Promise<StepValidation> {
  const { level, onStage, ...rest } = args;
  const body = { levelId: level.id, ...rest };
  if (rest.code !== undefined && onStage) return streamExecute(body, onStage);
  return postJson<StepValidation>('/api/validate-step', body, 60_000);
}

/** A check whose stream has been silent this long is given up (compiling is capped at 40 s, running at 5 s). */
const STREAM_STALL_MS = 90_000;

/**
 * Execute steps as NDJSON: one {"event":"stage"} line as the server starts compiling and another as
 * it starts running, then {"event":"result"}. An older server answers with plain JSON, which works too.
 */
async function streamExecute(body: Record<string, unknown>, onStage: (stage: RunStage) => void): Promise<StepValidation> {
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), STREAM_STALL_MS);
  const rearm = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), STREAM_STALL_MS); };
  try {
    const response = await postForEvents('/api/validate-step', body, controller.signal);
    if (!isNdjson(response)) return await response.json() as StepValidation;
    for await (const event of ndjsonEvents<{ event: string; stage?: RunStage; message?: string } & StepValidation>(response)) {
      rearm();
      if (event.event === 'stage' && event.stage) onStage(event.stage);
      else if (event.event === 'error') throw new TutorApiError(event.message ?? 'The runner failed.', 500);
      else if (event.event === 'result') {
        const { event: _event, ...result } = event;
        return result as StepValidation;
      }
    }
    throw new TutorApiError('The tutor server ended the check without a result.', 500);
  } catch (error) {
    if (error instanceof TutorApiError) throw error;
    // Status 0: the server was reached, so this is not a reason to fall back to offline mode.
    throw new TutorApiError(controller.signal.aborted ? 'The check took too long.' : 'The connection to the tutor server dropped.', 0);
  } finally {
    clearTimeout(timer);
  }
}
