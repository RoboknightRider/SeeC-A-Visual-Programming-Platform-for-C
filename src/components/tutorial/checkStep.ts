/** Checking a step on request: Check, Run & check, and a Run from the top bar. */
import { readsTypedInput } from '../../services/cText';
import {
  explainCompilerOutput, explainExitCode, expectedOutputOf, isUnreachable, staticHint, validateStep, TUTOR_OFFLINE_TEXT,
  type RunReport, type RunStage, type TutorialLevel, type TutorialStep,
} from '../../services/tutorApi';
import type { FlowSnapshot } from '../canvas/flowData';
import type { CheckResult, RunResult, TerminalBridge } from './types';
import { canvasPayload, canvasStepPassed, describeRegex, diagnoseStep, regressionReason, safeRegex, type Baseline } from './validation';

const wrongOutput = (output: string, step: TutorialStep) =>
  `The program printed:\n${output.slice(0, 500) || '(nothing)'}\nbut this step expects ${describeRegex(step.expectedValue ?? '')}.`;

// ---------------------------------------------------------------------------
// A Run from the top bar
// ---------------------------------------------------------------------------
/** The run's failure for the tutor, so hints and chat can explain it; null when it ended well. */
export function runError({ compileError, exitCode, errorText }: RunResult): string | null {
  if (compileError) return errorText?.slice(0, 3000) || "The program didn't compile.";
  if (exitCode !== 0) return `The program exited with code ${exitCode ?? 'unknown'}.\n${errorText ?? ''}`.trim();
  return null;
}

/** Whether a run does what an execute step asks. `error`: only when it ran, but printed something else. */
export function judgeRun(step: TutorialStep, result: RunResult): { passed: boolean; message: string; error?: string } {
  if (result.compileError) {
    const why = explainCompilerOutput(result.errorText ?? '');
    return {
      passed: false,
      message: why.length
        ? `The program didn't compile. ${why.join(' ')}`
        : "The program didn't compile. The terminal shows the compiler's message; the first line with error: names the line to check.",
    };
  }
  if (result.exitCode !== 0) return { passed: false, message: explainExitCode(result.exitCode) };
  const output = result.output.replace(/\r\n/g, '\n');
  const expected = safeRegex(step.expectedValue);
  if (!expected) return { passed: true, message: 'It runs!' };
  if (expected.test(output)) return { passed: true, message: 'It runs, and the output is right!' };
  return {
    passed: false,
    message: `Not quite. Expected output: ${(expectedOutputOf(step) ?? '').replace(/\n/g, ' / ')}. Compare it with the terminal.`,
    error: wrongOutput(output, step),
  };
}

// ---------------------------------------------------------------------------
// Check and Run & check
// ---------------------------------------------------------------------------
interface StepCheck {
  level: TutorialLevel;
  step: TutorialStep;
  stepIndex: number;
  code: string;
  /** What the learner typed in the Program input box. */
  stdin: string;
  /** The canvas now: it can change while the server is checking. */
  getFlow: () => FlowSnapshot;
  baseline: Baseline;
  terminal: TerminalBridge | null;
  onStage: (stage: RunStage) => void;
}

/** Why running the program now would only confuse the learner; null = go ahead. */
export function problemBeforeRun({ level, step, code, stdin, getFlow }: StepCheck): string | null {
  // Something an earlier step built is gone (a deleted Printf): the program would run but print
  // the wrong thing, so say what's missing instead of compiling it.
  const lost = regressionReason(step, level, getFlow());
  if (lost) return lost;
  // Without a Main node the generator emits no main(): explain that instead of a linker error.
  if (!/\bmain\s*\(/.test(code)) return "There's no program to run yet: add a Main node and connect your nodes to it.";
  // The Program input box shows for programs with scanf. Run empty, scanf gets nothing and the
  // output is wrong ("You are 0") for a reason the learner can't see: ask for the input first.
  if (readsTypedInput(code) && !stdin.trim()) {
    return 'This program waits for you to type something. Put a value in the Program input box first, then press Run & check.';
  }
  return null;
}

async function checkOnServer({ level, step, stepIndex, code, stdin, getFlow, baseline, onStage }: StepCheck): Promise<CheckResult> {
  if (step.stepType === 'execute') {
    const { passed, message, run } = await validateStep({ level, stepIndex, code, stdin, onStage });
    return { passed, message, run, source: 'server' };
  }
  const { passed, message } = await validateStep({ level, stepIndex, ...canvasPayload(step, level, getFlow(), baseline) });
  // The server checks this step's own node; a value an earlier step set must also still hold
  // (the Switch's day, while the Case gets 2). That needs the whole canvas, so it's checked here.
  const regression = regressionReason(step, level, getFlow());
  // Say what exactly is still wrong (the server's message is generic).
  const detail = regression ?? (passed ? null : diagnoseStep(step, level, getFlow(), baseline));
  return { passed: passed && !regression, message: detail ?? message, source: 'server' };
}

/** No tutor server: canvas steps are checked here, programs run with the app's own runner. */
function checkInBrowser({ level, step, code, stdin, getFlow, baseline, terminal }: StepCheck): CheckResult {
  if (step.stepType !== 'execute') {
    const passed = canvasStepPassed(step, level, getFlow(), baseline);
    return { passed, source: 'browser', message: passed ? 'Nice work!' : diagnoseStep(step, level, getFlow(), baseline) ?? staticHint(step) };
  }
  if (!terminal) {
    return {
      passed: false, source: 'browser',
      message: `${TUTOR_OFFLINE_TEXT}, so the code can't be checked here. Press Run in the top bar instead: this step is also checked from the program's output.`,
    };
  }
  // The step is then checked from the program's output (judgeRun).
  terminal.log('Status', `${TUTOR_OFFLINE_TEXT}, so the program runs with the app's own runner instead.`);
  terminal.run(stdin);
  const input = readsTypedInput(code) ? ` (your Program input "${stdin.trim()}" was sent to it)` : '';
  return {
    passed: false, source: 'browser',
    message: `${TUTOR_OFFLINE_TEXT}, so the program is running in the terminal below. This step is checked from its output${input}.`,
  };
}

/** Never throws: a server that can't be reached or fails becomes part of the result. */
export async function runStepCheck(check: StepCheck): Promise<CheckResult> {
  try {
    return await checkOnServer(check);
  } catch (error) {
    if (isUnreachable(error)) return checkInBrowser(check);
    const why = error instanceof Error ? error.message : 'unknown error';
    return { passed: false, source: 'server', message: `The tutor server couldn't check this step: ${why}.` };
  }
}

/** The program never started: it wasn't accepted, didn't compile, or there is no compiler. */
export const neverRan = (run: RunReport) => ['compile', 'policy', 'unavailable'].includes(run.stage);

/** Run & check's failure for the tutor: plain-language explanations first, then the raw output. */
export function checkError(run: RunReport, passed: boolean, step: TutorialStep): string | null {
  if (!run.ok) {
    return [run.message, ...run.explanations.slice(1), run.compile_output || run.stderr].filter(Boolean).join('\n').slice(0, 3000);
  }
  return passed ? null : wrongOutput(run.stdout, step);
}

/**
 * Run & check in the terminal: only what a real terminal shows (the program's output, compiler or
 * runtime errors, the exit code). Whether the output is right is said on the guide card.
 */
export function showRunInTerminal(run: RunReport, terminal: TerminalBridge) {
  if (neverRan(run)) {
    terminal.log('Error', run.compile_output || run.message);
    return;
  }
  if (run.stdout) terminal.log('Outputs', run.stdout.replace(/\n$/, ''));
  if (run.stderr) terminal.log('Error', run.stderr);
  if (run.exit_code !== null) terminal.log('Status', `Process exited with code ${run.exit_code}`);
}
