import React from 'react';
import { createPortal } from 'react-dom';
import { useStableCallback } from '../../hooks/useStableCallback';
import { cn } from '../../lib/utils';
import type { LearnerContext, TutorialLevel } from '../../services/tutorApi';
import { GuideCard } from './GuideCard';
import { LearnTab, TheoryTab } from './LessonTabs';
import { LevelComplete } from './LevelComplete';
import { Spotlight, type SpotState } from './Spotlight';
import { StepTab } from './StepTab';
import { useTutorial } from './TutorialContext';
import { clearTutorChat, TutorTab } from './TutorTab';
import { useGuideCardLayout, type GuideCardLayout } from './useGuideCardLayout';
import { useHint } from './useHint';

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

/**
 * Amber outline and an "Extra" tag on nodes the level doesn't use. A style rule on React Flow's
 * own node wrappers, so it follows pans and zooms with no per-frame work.
 */
function ExtraNodeMarks({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  const sel = (suffix = '') => ids.map(id => `.react-flow__node[data-id="${CSS.escape(id)}"]${suffix}`).join(',\n');
  return (
    <style>{`
${sel()} { outline: 2px dashed rgb(245 158 11); outline-offset: 4px; border-radius: 10px; }
${sel('::after')} {
  content: 'Extra'; position: absolute; top: -14px; left: 10px; padding: 1px 6px; border-radius: 9999px;
  background: rgb(245 158 11); color: rgb(24 24 27); font: 700 10px/16px system-ui, sans-serif; pointer-events: none;
}`}</style>
  );
}

/** Everything on screen for the level being played. */
function LevelGuide({ level, code, card }: { level: TutorialLevel; code: string; card: GuideCardLayout }) {
  const { currentStep: step, stepIndex, levelComplete, targetSelector, extraNodeIds, lastError, describeCanvas } = useTutorial();
  const [tab, setTab] = React.useState<Tab>('step');
  const [collapsed, setCollapsed] = React.useState(false);
  const [spot, setSpot] = React.useState<SpotState>('none');
  const [stdin, setStdin] = React.useState('');

  /** Everything the tutor should see: the canvas, the generated code and the last failure. */
  const getContext = useStableCallback((): LearnerContext => ({ code, canvas: describeCanvas(), compilerErrors: lastError ?? '' }));
  const { hint, loading: hintLoading, ask: askHint } = useHint(level, getContext);

  React.useEffect(() => setTab('step'), [level.id, stepIndex]); // a new step starts with its instructions
  React.useEffect(() => setCollapsed(false), [level.id]);
  // A finished level's tutor chat is done with.
  React.useEffect(() => { if (levelComplete) clearTutorChat(level.id); }, [level.id, levelComplete]);

  return (
    <>
      <ExtraNodeMarks ids={extraNodeIds} />
      {!collapsed && !levelComplete && <Spotlight selector={targetSelector} onStateChange={setSpot} />}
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
                {tab === 'tutor' && <TutorTab key={level.id} level={level} stepIndex={stepIndex} getContext={getContext} />}
              </div>
            </>
          )}
        </GuideCard>,
        document.body,
      )}
    </>
  );
}

/** Spotlight + guide card for the active level. Render it inside the canvas area. */
export const TutorialOverlay = React.memo(({ code }: { code: string }) => {
  const { activeLevel, reportGuideCardRect } = useTutorial();
  const card = useGuideCardLayout();

  // Tell the tutorial where the card covers the canvas, so a level's starter nodes are fitted
  // beside it. Moved over the palette or code panel, it covers nothing: the whole canvas is free.
  const { canvas } = card;
  const { x, y, w } = card.layout;
  React.useEffect(() => {
    if (!canvas) return;
    const left = x - canvas.left;
    const right = left + w;
    const overlaps = right > 0 && left < canvas.width && y < canvas.top + canvas.height;
    reportGuideCardRect(overlaps
      ? { left: Math.max(0, left), right: Math.min(canvas.width, right), containerWidth: canvas.width }
      : { left: 0, right: 0, containerWidth: canvas.width });
  }, [canvas, x, y, w, reportGuideCardRect]);

  return (
    <>
      {/* Always there: measures the canvas area even while no level is active. */}
      <div ref={card.probeRef} aria-hidden="true" className="pointer-events-none absolute inset-0" />
      {activeLevel && <LevelGuide level={activeLevel} code={code} card={card} />}
    </>
  );
});
