import type React from 'react';
import { ChevronDown, ChevronUp, GripVertical, List, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { levelXp, type TutorialLevel } from '../../services/tutorApi';
import { SoundToggle } from './SoundToggle';
import { useTutorial } from './TutorialContext';
import { TutorModeBadge, useTutorStatus } from './TutorMode';
import type { GuideCardLayout } from './useGuideCardLayout';

export const ICON_BUTTON_CLASS = 'flex items-center justify-center rounded-md p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:pointer-events-none disabled:opacity-40';

interface GuideCardProps {
  card: GuideCardLayout;
  level: TutorialLevel;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  children: React.ReactNode;
}

/** The title bar: drag to move, double-click to reset position and size. */
function Header({ card, level, collapsed, setCollapsed }: Omit<GuideCardProps, 'children'>) {
  const { levelComplete, stepIndex, earnedXp, openLevelSelector, exitTutorial } = useTutorial();
  // Which AI is answering (the Tutor tab shows details).
  const [tutorStatus] = useTutorStatus();
  return (
    <header
      onPointerDown={(e) => card.startDrag(e, 'move')}
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button:not([data-drag-handle])')) card.reset(); }}
      title="Drag to move anywhere · double-click to reset"
      className="flex cursor-move touch-none select-none items-center gap-1.5 py-1.5 pl-1 pr-1.5"
    >
      <button
        type="button"
        data-drag-handle
        onKeyDown={(e) => card.onHandleKeyDown(e, 'move')}
        aria-label="Move tutorial card (arrow keys)"
        className="cursor-move rounded p-0.5 text-zinc-700 hover:text-zinc-400 focus:text-emerald-400 focus:outline-none"
      >
        <GripVertical size={12} />
      </button>
      <p className="min-w-0 flex-1 truncate text-xs font-semibold" title={`Level ${level.levelIndex + 1}: ${level.displayName}`}>
        <span className="text-zinc-500">{level.levelIndex + 1} ·</span> {level.displayName}
      </p>
      <span className="shrink-0 text-[10px] tabular-nums text-zinc-500">
        {levelComplete ? 'Done' : `${stepIndex + 1}/${level.tutorialSteps.length}`} · {earnedXp}/{levelXp(level)} XP
      </span>
      {tutorStatus && <TutorModeBadge mode={tutorStatus.mode} compact />}
      <SoundToggle className={ICON_BUTTON_CLASS} />
      <button type="button" onClick={openLevelSelector} title="All levels" aria-label="All levels" className={ICON_BUTTON_CLASS}><List size={13} /></button>
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        title={collapsed ? 'Expand' : 'Minimize'}
        aria-label={collapsed ? 'Expand tutorial' : 'Minimize tutorial'}
        className={ICON_BUTTON_CLASS}
      >
        {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
      </button>
      <button type="button" onClick={() => exitTutorial()} title="Exit tutorial and restore your canvas" aria-label="Exit tutorial" className={ICON_BUTTON_CLASS}><X size={13} /></button>
    </header>
  );
}

function StepProgress({ steps }: { steps: number }) {
  const { levelComplete, stepIndex } = useTutorial();
  return (
    <div className="flex gap-0.5 px-2" aria-hidden="true">
      {Array.from({ length: steps }, (_, i) => (
        <span
          key={i}
          className={cn(
            'h-[3px] flex-1 rounded-full',
            levelComplete || i < stepIndex ? 'bg-emerald-500' : i === stepIndex ? 'bg-emerald-500/50' : 'bg-zinc-800',
          )}
        />
      ))}
    </div>
  );
}

/** Right edge, bottom edge and corner. */
function ResizeHandles({ card }: { card: GuideCardLayout }) {
  return (
    <>
      <div
        aria-hidden="true"
        onPointerDown={(e) => card.startDrag(e, 'e')}
        className="absolute right-0 top-3 bottom-3 w-1.5 cursor-ew-resize touch-none"
      />
      <div
        aria-hidden="true"
        onPointerDown={(e) => card.startDrag(e, 's')}
        className="absolute bottom-0 left-3 right-3 h-1.5 cursor-ns-resize touch-none"
      />
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize tutorial card (arrow keys)"
        title="Drag to resize"
        onPointerDown={(e) => card.startDrag(e, 'se')}
        onKeyDown={(e) => card.onHandleKeyDown(e, 'se')}
        className="absolute bottom-0 right-0 flex h-3.5 w-3.5 cursor-nwse-resize touch-none items-end justify-end p-0.5 text-zinc-700 hover:text-zinc-400 focus:text-emerald-400 focus:outline-none"
      >
        <svg viewBox="0 0 8 8" className="h-2 w-2" aria-hidden="true">
          <path d="M7 1L1 7M7 4L4 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      </div>
    </>
  );
}

/** The card's frame: header, progress bar and resize handles around whatever the level shows now. */
export function GuideCard({ card, level, collapsed, setCollapsed, children }: GuideCardProps) {
  return (
    <aside
      ref={card.cardRef}
      aria-label={`Tutorial: ${level.displayName}`}
      style={collapsed ? { ...card.style, height: undefined } : card.style}
      className="seec-tutorial fixed z-[95] *:[zoom:var(--guide-scale)] flex flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/90 text-zinc-100 shadow-xl backdrop-blur"
    >
      <Header card={card} level={level} collapsed={collapsed} setCollapsed={setCollapsed} />
      <StepProgress steps={level.tutorialSteps.length} />
      {!collapsed && children}
      {!collapsed && <ResizeHandles card={card} />}
    </aside>
  );
}
