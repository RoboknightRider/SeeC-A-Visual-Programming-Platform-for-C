/**
 * Level 0: a look around SeeC's screen. It opens with a map: the screen itself, every area a button
 * to tap. Then it lights up one area at a time with a small moving picture and something to try, and
 * ends by offering Level 1. A small
 * program is on the canvas meanwhile, so the code panel has code and Run really runs.
 */
import React from 'react';
import {
  ArrowLeft, ArrowRight, Blocks, Bug, Check, Code, FolderOpen, GraduationCap, MessageSquare, MousePointerClick, Play, Rocket,
  Settings, Terminal, Workflow, Wrench, X, type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { play } from '../../services/sounds';
import {
  CanvasScene, ChatScene, CodeScene, DebugButtonsScene, DebugScene, FilesScene, LevelsScene, NodesScene, RunScene, SettingsScene,
  TerminalScene, ToolsScene,
} from './tourScenes';
import { useTutorial } from './TutorialContext';

interface Stop {
  title: string;
  Icon: LucideIcon;
  /** Everything matching it is lit up as one area. */
  selector: string;
  /** One short line; the picture says the rest. */
  text: string;
  Scene: React.ComponentType;
  /** What the learner can do right here. */
  tryIt?: string;
  /** What `tryIt` is about, when it isn't the whole area. Only this can be clicked. */
  trySelector?: string;
  /** Trying it ticks it off, but doesn't move the tour on. */
  stay?: boolean;
  /** Second look at the stop before: this has to be open for it. The learner can use it, and the tour moves on when it closes. */
  needs?: TourNeed;
}

/** What App opens for a stop. */
export type TourNeed = 'debugger' | 'settings';

const STOPS: Stop[] = [
  {
    title: 'Nodes', Icon: Blocks, selector: '[data-tour="palette"]', Scene: NodesScene,
    text: 'Your building blocks. Each one is a piece of C.',
    tryIt: 'Click Variable to add it!', trySelector: '[data-tutorial="palette-item-variable"]',
  },
  {
    title: 'Canvas', Icon: Workflow, selector: '[data-tour="canvas"]', Scene: CanvasScene,
    text: 'Join nodes with wires. The program follows them.',
    tryIt: 'Drag a node somewhere else!', stay: true,
  },
  {
    title: 'Canvas tools', Icon: Wrench, selector: '[data-tour="canvas-tools"]', Scene: ToolsScene,
    text: 'Messy canvas? One click lines it up.',
    tryIt: 'Press the first button!', trySelector: '[data-tour="canvas-tools"] button[title="Auto Layout"]',
  },
  {
    title: 'C code', Icon: Code, selector: '[data-tour="code"]', Scene: CodeScene,
    text: 'SeeC writes the real C while you build.',
  },
  {
    title: 'Run', Icon: Play, selector: '[data-tutorial="run-button"]', Scene: RunScene,
    text: 'Starts your program.',
    tryIt: 'Press Run!',
  },
  {
    title: 'Terminal', Icon: Terminal, selector: '[data-tour="terminal"]', Scene: TerminalScene,
    text: 'What your program prints. You can answer it here too.',
  },
  {
    title: 'Debug Mode', Icon: Bug, selector: '[data-tour="debug"]', Scene: DebugScene,
    text: 'Runs one line at a time and shows your variables.',
    tryIt: 'Press Debug Mode!',
  },
  {
    title: 'Debug buttons', Icon: Bug, selector: '[data-tour="debug-buttons"]', needs: 'debugger', Scene: DebugButtonsScene,
    text: 'Paused! The lit line runs next.',
    tryIt: 'Press Step Over and watch the line move!',
  },
  {
    title: 'Chat', Icon: MessageSquare, selector: '[data-tour="chat"]', Scene: ChatScene,
    text: 'Stuck? Ask the AI helper.',
  },
  {
    title: 'Save, load and export', Icon: FolderOpen, selector: '[data-tour="files"]', Scene: FilesScene,
    text: 'Save before you close SeeC.',
  },
  {
    title: 'Levels', Icon: GraduationCap, selector: '[data-tutorial="levels-button"]', Scene: LevelsScene,
    text: 'Play lessons, earn XP, unlock more.',
  },
  {
    title: 'Settings', Icon: Settings, selector: '[data-tour="settings"]', Scene: SettingsScene,
    text: 'Make SeeC yours.',
    tryIt: 'Press the gear!',
  },
  {
    title: 'Inside Settings', Icon: Settings, selector: '[data-tour="settings-window"]', needs: 'settings', Scene: SettingsScene,
    text: 'Changes apply at once. Try one!',
  },
];

/** The parts of the screen: numbered on the map and counted in the tour. */
const PARTS = STOPS.filter(stop => !stop.needs);

const AREA_SELECTORS = STOPS.map(stop => stop.selector);
const TRY_SELECTORS = STOPS.map(stop => stop.trySelector ?? stop.selector);

interface Area { left: number; top: number; width: number; height: number }
const PAD = 6;
const GAP = 18;
const EDGE = 12;
const CARD_WIDTH = 340;

/** The on-screen area around everything `selector` matches, a little larger than it. */
function measure(selector: string): Area | null {
  const boxes = [...document.querySelectorAll(selector)].map(el => el.getBoundingClientRect()).filter(b => b.width && b.height);
  if (!boxes.length) return null;
  const left = Math.max(2, Math.min(...boxes.map(b => b.left)) - PAD);
  const top = Math.max(2, Math.min(...boxes.map(b => b.top)) - PAD);
  const right = Math.min(window.innerWidth - 2, Math.max(...boxes.map(b => b.right)) + PAD);
  const bottom = Math.min(window.innerHeight - 2, Math.max(...boxes.map(b => b.bottom)) + PAD);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

/** Where every stop is, kept up to date while panels open and the window changes size. */
function useAreas(selectors: string[]) {
  const [areas, setAreas] = React.useState<(Area | null)[]>([]);
  React.useEffect(() => {
    let last = '';
    let frame = 0;
    const tick = () => {
      const next = selectors.map(measure);
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setAreas(next); }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [selectors]);
  return areas;
}

const clampTo = (value: number, max: number) => Math.max(EDGE, Math.min(value, max));

/** Beside the lit area, on the first side with room; in the corner when it fills the window. */
function cardPosition(area: Area | null, width: number, height: number) {
  const maxLeft = window.innerWidth - width - EDGE;
  const maxTop = window.innerHeight - height - EDGE;
  if (!area) return { left: clampTo(maxLeft / 2, maxLeft), top: clampTo(maxTop / 2, maxTop) };
  const right = area.left + area.width, bottom = area.top + area.height;
  const midX = clampTo(area.left + area.width / 2 - width / 2, maxLeft);
  const midY = clampTo(area.top + area.height / 2 - height / 2, maxTop);
  if (area.height < 80 && bottom + GAP <= maxTop) return { left: midX, top: bottom + GAP };
  if (right + GAP <= maxLeft) return { left: right + GAP, top: midY };
  if (area.left - GAP - width >= EDGE) return { left: area.left - GAP - width, top: midY };
  if (area.top - GAP - height >= EDGE) return { left: midX, top: area.top - GAP - height };
  if (bottom + GAP <= maxTop) return { left: midX, top: bottom + GAP };
  return { left: maxLeft, top: maxTop };
}

const MAP = -1;
const FINISH = STOPS.length;

const primaryButton = 'flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-emerald-500';
const quietButton = 'flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100';

interface UiTourProps {
  /** Makes every area visible: the tour can't point at a closed panel. */
  onOpen: () => void;
  /** Opens what a stop needs and closes what the others left open. */
  onNeed: (need: TourNeed | null) => void;
}

export function UiTour({ onOpen, onNeed }: UiTourProps) {
  const { tourOpen } = useTutorial();
  React.useEffect(() => { if (tourOpen) onOpen(); }, [tourOpen, onOpen]);
  return tourOpen ? <Tour onNeed={onNeed} /> : null; // unmounted when closed, so it always starts from the map
}

function Tour({ onNeed }: Pick<UiTourProps, 'onNeed'>) {
  const { levels, startLevel, closeTour, completeTour } = useTutorial();
  const [index, setIndex] = React.useState(MAP);
  /** The stops the learner has been to. */
  const [visited, setVisited] = React.useState<ReadonlySet<number>>(new Set());
  const [tried, setTried] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cardSize, setCardSize] = React.useState({ width: CARD_WIDTH, height: 240 });
  const cardRef = React.useRef<HTMLElement>(null);
  const mainButtonRef = React.useRef<HTMLButtonElement>(null);
  const areas = useAreas(AREA_SELECTORS);
  const tryAreas = useAreas(TRY_SELECTORS);

  const stop = STOPS[index] as Stop | undefined;
  const area = stop ? areas[index] ?? null : null;

  const goTo = React.useCallback((next: number) => {
    setError(null);
    setTried(false);
    setVisited(before => new Set(before).add(next));
    setIndex(next);
    if (next === FINISH) { completeTour(); play('level'); }
  }, [completeTour]);

  // The canvas is locked while the example program runs or is being debugged, so leaving can take a moment.
  const leaveTimerRef = React.useRef(0);
  React.useEffect(() => () => window.clearTimeout(leaveTimerRef.current), []);
  const leave = React.useCallback((how: () => boolean) => {
    window.clearTimeout(leaveTimerRef.current);
    const attempt = (triesLeft: number) => {
      onNeed(null);
      if (how()) return;
      if (triesLeft) leaveTimerRef.current = window.setTimeout(attempt, 100, triesLeft - 1);
      else setError('The program is still running. Try again in a moment.');
    };
    attempt(30);
  }, [onNeed]);
  const close = React.useCallback(() => leave(closeTour), [leave, closeTour]);

  const firstLevel = levels[0];
  const startFirstLevel = () => leave(() => Boolean(firstLevel) && startLevel(firstLevel.id));

  const need = stop?.needs ?? null;
  React.useEffect(() => { onNeed(need); }, [index, need, onNeed]);

  // The learner closed it (Stop, the last line, the window's X): on to the next stop.
  const shown = Boolean(area);
  const wasShownRef = React.useRef(false);
  React.useEffect(() => { wasShownRef.current = false; }, [index]);
  React.useEffect(() => {
    if (shown) wasShownRef.current = true;
    else if (need && wasShownRef.current) goTo(index + 1);
  }, [shown, need, index, goTo]);

  React.useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const update = () => setCardSize({ width: card.offsetWidth, height: card.offsetHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    mainButtonRef.current?.focus({ preventScroll: true });
    // The top bar scrolls sideways on a narrow window.
    if (stop) document.querySelector(stop.trySelector ?? stop.selector)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [index, stop]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.matches('input, select, textarea');
      if (event.key === 'Escape') close();
      else if (typing) return;
      else if (event.key === 'ArrowRight' && index < FINISH) goTo(index + 1);
      else if (event.key === 'ArrowLeft' && index > MAP) goTo(index - 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, goTo, index]);

  // "Try it": using the real button moves on to where its result shows.
  React.useEffect(() => {
    if (!stop?.tryIt || stop.needs) return;
    const target = document.querySelector(stop.trySelector ?? stop.selector);
    let timer = 0;
    // After the button's own handler: the next stop would otherwise open the same thing first.
    const onClick = () => {
      if (stop.stay) return;
      timer = window.setTimeout(() => { play('step'); goTo(index + 1); });
    };
    // A node that was dragged; React Flow marks it while it moves.
    let moved = false;
    const onMove = () => { moved ||= Boolean(target?.querySelector('.react-flow__node.dragging')); };
    const onUp = () => { if (moved) { moved = false; play('step'); setTried(true); } };
    target?.addEventListener('click', onClick);
    if (stop.stay) {
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    }
    return () => {
      window.clearTimeout(timer);
      target?.removeEventListener('click', onClick);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [stop, index, goTo]);

  const tryArea = !stop || !area ? null : stop.needs ? area : stop.tryIt ? tryAreas[index] ?? null : null;
  const hole = tryArea
    ? `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z M${tryArea.left} ${tryArea.top}h${tryArea.width}v${tryArea.height}h${-tryArea.width}Z")`
    : undefined;

  const position = cardPosition(area, cardSize.width, cardSize.height);
  // The lit line in the code must stay in view.
  const codeArea = need === 'debugger' ? areas[STOPS.findIndex(({ title }) => title === 'C code')] : null;
  if (codeArea) position.left = clampTo(position.left, codeArea.left - GAP - cardSize.width);

  return (
    <div className="seec-tutorial">
      {/* Keeps clicks off the page, except on a "try it" button */}
      <div className={cn('fixed inset-0 z-[115]', !area && 'bg-black/45')} style={{ clipPath: hole }} />

      {/* The map: the screen itself, each area a button */}
      {index === MAP && areas.map((box, i) => {
        if (!box || STOPS[i].needs) return null;
        const { title, Icon } = STOPS[i];
        const small = box.height < 90; // a bar or a button: its badge hangs below, the name shows on hover
        const seen = visited.has(i);
        return (
          <button
            key={title}
            type="button"
            onClick={() => goTo(i)}
            aria-label={seen ? `${title} (seen)` : title}
            className="group fixed z-[116] rounded-lg border-2 border-dashed border-emerald-500/60 transition-colors duration-200 hover:border-solid hover:border-emerald-400 hover:bg-[rgb(16_185_129/0.15)] focus-visible:border-solid focus-visible:border-emerald-400 focus-visible:bg-[rgb(16_185_129/0.15)] focus-visible:outline-none"
            style={box}
          >
            <span className={cn('absolute flex flex-col items-center gap-1', small ? 'left-1/2 top-full -translate-x-1/2 -translate-y-1/3' : 'bottom-3 left-3')}>
              <span className={cn(
                'relative flex items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg transition-transform group-hover:scale-110',
                small ? 'h-8 w-8' : 'h-11 w-11',
              )}>
                <Icon size={small ? 15 : 20} />
                {seen && <Check size={12} strokeWidth={4} className="absolute -right-1 -top-1 rounded-full bg-white p-0.5 text-emerald-700" />}
              </span>
              <span className={cn(
                'whitespace-nowrap rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-bold text-zinc-100 shadow',
                small && 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
              )}>
                {title}
              </span>
            </span>
          </button>
        );
      })}

      {/* One area lit up; it glides from one to the next */}
      {area && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[116] rounded-xl border-2 border-emerald-400 motion-safe:transition-all motion-safe:duration-300"
          style={{ ...area, boxShadow: `0 0 0 9999px rgba(0, 0, 0, ${need === 'debugger' ? 0.4 : 0.68}), 0 0 0 5px rgba(16, 185, 129, 0.3), 0 0 32px 6px rgba(16, 185, 129, 0.45)` }}
        >
          <span className="absolute -inset-1 rounded-xl border-2 border-emerald-400 motion-safe:animate-pulse" />
        </div>
      )}

      {/* The button to press, when it is only a part of the lit area */}
      {stop?.trySelector && tryArea && (
        <div aria-hidden="true" className="pointer-events-none fixed z-[116] rounded-lg border-2 border-emerald-400 bg-[rgb(16_185_129/0.15)] motion-safe:animate-pulse" style={tryArea} />
      )}

      <section
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        className="fixed z-[117] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100 shadow-2xl motion-safe:transition-[left,top] motion-safe:duration-300"
        style={{ ...position, width: stop || index === FINISH ? CARD_WIDTH : 280, maxWidth: 'calc(100vw - 24px)' }}
      >
        <button
          type="button"
          onClick={close}
          className="absolute right-3 top-3 rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          aria-label="Close the tour"
        >
          <X size={16} />
        </button>

        {index === MAP && (
          <>
            <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-400">Level 0</p>
            <h2 id="tour-title" className="mt-1 text-xl font-bold">Meet SeeC</h2>
            <p className="mt-1 text-sm text-zinc-400">Tap any part of the screen.</p>
            <div className="mt-3 flex gap-1" role="img" aria-label={`${PARTS.filter(part => visited.has(STOPS.indexOf(part))).length} of ${PARTS.length} parts seen`}>
              {PARTS.map(part => (
                <span key={part.title} className={cn('h-1.5 flex-1 rounded-full', visited.has(STOPS.indexOf(part)) ? 'bg-emerald-500' : 'bg-zinc-800')} />
              ))}
            </div>
            <button ref={mainButtonRef} type="button" onClick={() => goTo(0)} className={cn(primaryButton, 'mt-4 w-full')}>
              Show me around <ArrowRight size={15} />
            </button>
          </>
        )}

        {stop && (
          <div key={index} aria-live="polite">
            <div className="flex items-center gap-3 pr-6">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20">
                <stop.Icon size={20} className="text-emerald-400" />
              </span>
              <div>
                <h2 id="tour-title" className="text-base font-bold leading-tight">{stop.title}</h2>
                <p className="mt-0.5 text-sm leading-snug text-zinc-300">{stop.text}</p>
              </div>
            </div>
            <div className="mt-3"><stop.Scene /></div>
            {stop.tryIt && (
              <p className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-500/20 p-2.5 text-sm font-bold text-emerald-400">
                {tried
                  ? <><Check size={16} className="shrink-0" />Nice!</>
                  : <><MousePointerClick size={16} className="shrink-0 motion-safe:animate-bounce" />{stop.tryIt}</>}
              </p>
            )}
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
              <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${((index + 1) / STOPS.length) * 100}%` }} />
            </div>
            <div className="mt-4 flex items-center justify-between gap-2">
              <button type="button" onClick={() => goTo(index - 1)} className={quietButton}><ArrowLeft size={15} /> Back</button>
              <button ref={mainButtonRef} type="button" onClick={() => goTo(index + 1)} className={primaryButton}>
                {index + 1 === FINISH ? 'Finish' : 'Next'} <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}

        {index === FINISH && (
          <div className="text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20">
              <Rocket size={28} className="text-emerald-400 motion-safe:animate-bounce" />
            </span>
            <h2 id="tour-title" className="mt-3 text-xl font-bold">You know your way around!</h2>
            <p className="mt-1 text-sm text-zinc-400">Now build your first program.</p>
            <button ref={mainButtonRef} type="button" onClick={startFirstLevel} className={cn(primaryButton, 'mt-5 w-full')}>
              Start Level 1: {firstLevel?.displayName} <ArrowRight size={15} />
            </button>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => goTo(MAP)} className={cn(quietButton, 'flex-1')}>Back to the map</button>
              <button type="button" onClick={close} className={cn(quietButton, 'flex-1')}>Explore on my own</button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="mt-3 text-xs text-amber-400">{error}</p>}
      </section>
    </div>
  );
}
