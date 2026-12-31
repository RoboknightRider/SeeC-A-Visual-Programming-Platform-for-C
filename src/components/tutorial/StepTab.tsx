import type React from 'react';
import {
  Cable, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Lightbulb, Loader2, MousePointer2, Play, RotateCcw, SkipForward,
  SlidersHorizontal, type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { readsTypedInput } from '../../services/cText';
import {
  draggedTypeOf, expectedOutputOf, nodeDefinition, type Hint, type StepType, type TutorialLevel, type TutorialStep,
} from '../../services/tutorApi';
import { GeneratingIndicator } from './AnswerNotes';
import { CheckResultPanel } from './CheckResultPanel';
import { ICON_BUTTON_CLASS } from './GuideCard';
import { useTutorial } from './TutorialContext';
import type { Feedback } from './types';

const STEP_META: Record<StepType, { icon: LucideIcon; label: string }> = {
  drag: { icon: MousePointer2, label: 'Drag' },
  configure: { icon: SlidersHorizontal, label: 'Configure' },
  connect: { icon: Cable, label: 'Connect' },
  execute: { icon: Play, label: 'Run' },
};

/**
 * Before the instruction: what the node is and why this step needs it. A drag step defines the
 * node it adds; the level's first step always defines the level's node. Every drag and connect
 * step says why (the `why` in node_tutorials.json).
 */
function StepContext({ level, step, stepIndex }: { level: TutorialLevel; step: TutorialStep; stepIndex: number }) {
  const type = draggedTypeOf(step) ?? (stepIndex === 0 ? level.seecNodeType : null);
  const definition = type ? nodeDefinition(type) : null;
  if (!definition && !step.why) return null;
  return (
    <div className="space-y-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-[12px] leading-snug">
      {definition && (
        <p>
          <span className="font-semibold text-zinc-200">What is {/^[aeiou]/i.test(definition.name) ? 'an' : 'a'} {definition.name} node? </span>
          <span className="text-zinc-300">{definition.summary}</span>
        </p>
      )}
      {step.why && (
        <p>
          <span className="font-semibold text-emerald-400">{step.stepType === 'configure' ? 'How it works: ' : 'Why this step? '}</span>
          <span className="whitespace-pre-line text-zinc-300">{step.why}</span>
        </p>
      )}
    </div>
  );
}

const FEEDBACK_CLASS = {
  success: 'bg-emerald-500/15 text-emerald-400',
  warning: 'bg-amber-500/15 text-amber-400',
  info: 'bg-zinc-800 text-zinc-300',
};

export const FeedbackLine = ({ feedback }: { feedback: NonNullable<Feedback> }) => (
  <p role="status" className={cn('rounded-md px-2 py-1.5 text-[11px]', FEEDBACK_CLASS[feedback.tone])}>{feedback.text}</p>
);

const HintBox = ({ hint }: { hint: Hint }) => (
  <div className="rounded-md bg-zinc-950 px-2 py-1.5 text-[11px] text-zinc-300">
    <p className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
      <Lightbulb size={10} /> {hint.source === 'ai' ? `Tutor hint · ${hint.mode === 'cloud' ? 'Online' : 'Local'}` : 'Hint'}
    </p>
    {hint.hint}
    {hint.notice && <p className="mt-1 text-[10px] text-amber-400">{hint.notice}</p>}
  </div>
);

/** Check, or Run & check on a run step; while that goes on, how far it is. */
function CheckButton({ step, onCheck }: { step: TutorialStep; onCheck: () => void }) {
  const { checking, runStage } = useTutorial();
  const execute = step.stepType === 'execute';
  let icon: React.ReactNode = execute ? <Play size={11} fill="currentColor" /> : <CheckCircle2 size={11} />;
  let label = execute ? 'Run & check' : 'Check';
  if (checking) {
    icon = <Loader2 size={11} className="animate-spin" />;
    label = !execute ? 'Checking…' : runStage === 'running' ? 'Running program…' : 'Compiling C code…';
  }
  return (
    <button
      type="button"
      onClick={onCheck}
      disabled={checking}
      title={execute
        ? 'Compile the generated code, run it in the terminal and compare its output'
        : 'See exactly what is still missing. Steps also pass on their own as soon as they are done.'}
      className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
    >
      {icon}
      {label}
    </button>
  );
}

/** Reset, back, forward, and on to the next level. */
function StepNavigation() {
  const { stepIndex, furthestStep, checking, resetStep, previousStep, nextStep, skipLevel } = useTutorial();
  return (
    <div className="ml-auto flex items-center">
      <button
        type="button"
        onClick={resetStep}
        disabled={checking}
        title="Reset step: put the canvas back the way it was when this step began (XP is kept)"
        aria-label="Reset step"
        className={ICON_BUTTON_CLASS}
      >
        <RotateCcw size={13} />
      </button>
      <button type="button" onClick={previousStep} disabled={stepIndex === 0} title="Previous step" aria-label="Previous step" className={ICON_BUTTON_CLASS}>
        <ChevronLeft size={14} />
      </button>
      {stepIndex < furthestStep && (
        <button type="button" onClick={nextStep} title="Next step (one you already finished)" aria-label="Next step" className={ICON_BUTTON_CLASS}>
          <ChevronRight size={14} />
        </button>
      )}
      <button
        type="button"
        onClick={skipLevel}
        disabled={checking}
        title="Skip this level and go to the next one. It stays unfinished; you can play it later from Levels."
        className="flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-50"
      >
        <SkipForward size={11} /> Skip level
      </button>
    </div>
  );
}

interface StepTabProps {
  level: TutorialLevel;
  step: TutorialStep;
  code: string;
  hint: Hint | null;
  hintLoading: boolean;
  onAskHint: () => void;
  /** What the learner typed in the Program input box. */
  stdin: string;
  setStdin: (stdin: string) => void;
  /** The spotlight has a target, but it isn't in view. */
  targetOffScreen: boolean;
}

/** The current step: what to do, how it's going, and the buttons to check it or get help. */
export function StepTab({ level, step, code, hint, hintLoading, onAskHint, stdin, setStdin, targetOffScreen }: StepTabProps) {
  const { stepIndex, furthestStep, feedback, lastCheck, extraNodesText, needsManualContinue, checkStep, continueStep } = useTutorial();
  const { icon: StepIcon, label } = STEP_META[step.stepType];
  const expectedOutput = expectedOutputOf(step);
  const check = () => void checkStep(code, stdin && !stdin.endsWith('\n') ? `${stdin}\n` : stdin);

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
        <StepIcon size={10} /> {label} · +{step.xpReward ?? 10} XP
        {stepIndex < furthestStep && <span className="font-normal normal-case tracking-normal text-zinc-500">· reviewing</span>}
      </p>
      <StepContext level={level} step={step} stepIndex={stepIndex} />
      <p className="text-[13px] leading-snug text-zinc-100">{step.instructionText}</p>

      {feedback && feedback.text !== lastCheck?.message && <FeedbackLine feedback={feedback} />}

      {hintLoading && <GeneratingIndicator className="rounded-md bg-zinc-950 px-2 py-1.5" />}
      {hint && !hintLoading && <HintBox hint={hint} />}

      {targetOffScreen && <p className="text-[10px] text-zinc-500">{step.stepType === 'connect' ? 'Part of the connection is' : 'The highlighted spot is'} off-screen: pan or zoom the canvas.</p>}
      {extraNodesText && (
        <p role="alert" className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-300">
          <CircleAlert size={12} className="mt-px shrink-0" /> <span>{extraNodesText}</span>
        </p>
      )}
      {expectedOutput !== null && (
        <div>
          <p className="mb-0.5 text-[10px] uppercase tracking-wider text-zinc-500">Expected output</p>
          <pre className="overflow-x-auto rounded-md bg-zinc-950 px-2 py-1 font-mono text-[11px] text-emerald-300">{expectedOutput}</pre>
        </div>
      )}
      {step.stepType === 'execute' && readsTypedInput(code) && (
        <label className="block text-[10px] text-zinc-500">
          Program input
          <textarea
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            rows={1}
            maxLength={2000}
            placeholder="e.g. 21"
            className="mt-0.5 w-full resize-y rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-500/50"
          />
        </label>
      )}

      {lastCheck && <CheckResultPanel result={lastCheck} expectedOutput={expectedOutput} />}

      <div className="flex flex-wrap items-center gap-1 pt-0.5">
        <CheckButton step={step} onCheck={check} />
        <button
          type="button"
          onClick={onAskHint}
          disabled={hintLoading}
          title={hint ? 'Another hint' : 'Get a tip on how to do this step'}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-50"
        >
          {hintLoading ? <Loader2 size={11} className="animate-spin" /> : <Lightbulb size={11} />}
          Hint
        </button>
        {needsManualContinue && (
          <button type="button" onClick={continueStep} className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500">
            Done
          </button>
        )}
        <StepNavigation />
      </div>
    </div>
  );
}
