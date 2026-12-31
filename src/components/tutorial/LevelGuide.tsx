import React from 'react';
import { createPortal } from 'react-dom';
import { useStableCallback } from '../../hooks/useStableCallback';
import { cn } from '../../lib/utils';
import type { LearnerContext, TutorialLevel } from '../../services/tutorApi';
import { NodeMark } from '../canvas/NodeMark';
import { GuideCard } from './GuideCard';
import { LearnTab, TheoryTab } from './LessonTabs';
import { LevelComplete } from './LevelComplete';
import { Spotlight, type SpotState } from './Spotlight';
import { StepTab } from './StepTab';
import { useTutorial } from './TutorialContext';
import { TutorTab } from './TutorTab';
import type { GuideCardLayout } from './useGuideCardLayout';
import { useHint } from './useHint';
import { useTutorChat } from './useTutorChat';

const TABS = [
  ['step', 'Step'],
  ['learn', 'Learn'],
  ['theory', 'Theory'],
  ['tutor', 'Tutor'],
] as const;
type Tab = (typeof TABS)[number][0];

function TabBar({ tab, setTab }: { tab: Tab; setTab: (tab: Tab) => void }) {
  return (
    <nav className="flex gap-3 border-b border-zinc-800 px-2.5 pt-1.5" role="tablist">
      {TABS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => setTab(id)}
          className={cn(
            '-mb-px border-b-2 pb-1 text-[11px] font-medium transition-colors',
            tab === id ? 'border-emerald-500 text-zinc-100' : 'border-transparent text-zinc-500 hover:text-zinc-200',
          )}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

/** Everything on screen for the level being played. Loaded with the first level; give it `key={level.id}`. */
export default function LevelGuide({ level, code, card }: { level: TutorialLevel; code: string; card: GuideCardLayout }) {
  const { currentStep: step, stepIndex, levelComplete, targetSelector, targetWire, extraNodeIds, lastError, describeCanvas } = useTutorial();
  const [tab, setTab] = React.useState<Tab>('step');
  const [collapsed, setCollapsed] = React.useState(false);
  const [spot, setSpot] = React.useState<SpotState>('none');
  const [stdin, setStdin] = React.useState('');

  /** Everything the tutor should see: the canvas, the generated code and the last failure. */
  const getContext = useStableCallback((): LearnerContext => ({ code, canvas: describeCanvas(), compilerErrors: lastError ?? '' }));
  const { hint, loading: hintLoading, ask: askHint } = useHint(level, getContext);

  const chat = useTutorChat(level, stepIndex, getContext);
  const { clear: clearChat } = chat;

  React.useEffect(() => setTab('step'), [stepIndex]); // a new step starts with its instructions
  React.useEffect(() => { if (levelComplete) clearChat(); }, [levelComplete, clearChat]); // that chat is done with

  return (
    <>
      {/* Nodes the level doesn't use. */}
      <NodeMark ids={extraNodeIds} label="Extra" color="rgb(245 158 11)" line="dashed" />
      {!collapsed && !levelComplete && <Spotlight selector={targetSelector} wire={targetWire} onStateChange={setSpot} />}
      {/* Rendered into <body> with position: fixed, so it can be moved anywhere in the window (over
          the palette, the code panel or the terminal), not just inside the canvas. */}
      {createPortal(
        <GuideCard card={card} level={level} collapsed={collapsed} setCollapsed={setCollapsed}>
          {levelComplete ? <LevelComplete level={level} /> : (
            <>
              <TabBar tab={tab} setTab={setTab} />
              <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
                {tab === 'step' && step && (
                  <StepTab
                    level={level}
                    step={step}
                    code={code}
                    hint={hint}
                    hintLoading={hintLoading}
                    onAskHint={askHint}
                    stdin={stdin}
                    setStdin={setStdin}
                    targetOffScreen={spot === 'hidden' && Boolean(targetSelector)}
                  />
                )}
                {tab === 'learn' && <LearnTab level={level} />}
                {tab === 'theory' && <TheoryTab level={level} />}
                {tab === 'tutor' && <TutorTab level={level} chat={chat} />}
              </div>
            </>
          )}
        </GuideCard>,
        document.body,
      )}
    </>
  );
}
