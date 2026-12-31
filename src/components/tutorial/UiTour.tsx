/**
 * Level 0: the learner builds a tiny program and tries each part of SeeC's screen on the way. It opens
 * with a map: the screen itself, every area a button to tap. Then it lights up one area at a time with
 * a small moving picture of what to do there, and ends by offering Level 1. The canvas starts empty; a
 * stop that is jumped to gets the nodes it needs.
 */
import React from 'react';
import {
  ArrowLeft, ArrowRight, Blocks, Bug, Cable, Check, Code, FolderOpen, GraduationCap, MessageSquare, MousePointerClick, Play, Rocket,
  Settings, Terminal, Workflow, Wrench, X, type LucideIcon,
} from 'lucide-react';
import { useStore, useStoreApi, type Edge, type Node } from '@xyflow/react';
import { useStableCallback } from '../../hooks/useStableCallback';
import { cn } from '../../lib/utils';
import { play } from '../../services/sounds';
import {
  AiScene, BugScene, ChatScene, ClickScene, CodeScene, ConnectScene, DragScene, FilesScene, LevelsScene, MoveScene, PathScene,
  RunScene, SettingsScene, TerminalScene, ToolsScene,
} from './tourScenes';
import { useTutorial } from './TutorialContext';
import type { TourCanvas } from './types';

interface Stop {
  title: string;
  Icon: LucideIcon;
  /** Everything matching it is one area: its place on the map, and what is lit up. */
  selector: string;
  /** What is lit up, when that is more than its place on the map. */
  light?: string;
  /** One short line; the picture says the rest. */
  text: string;
  Scene: React.ComponentType<{ onDone: () => void }>;
  /** What the learner can do right here. */
  tryIt?: string;
  /** What `tryIt` needs, when it isn't the whole area. Only this can be clicked; [] when it is on the card. */
  holes?: string[];
  /** The button in the area to point at. */
  point?: string;
  /**
   * When `tryIt` is done, which is what unlocks Next. 'press': the button was clicked. 'move': a node was
   * dragged. 'ask': a question was sent in the Chat. 'scene': the picture says so. A function: the canvas shows it.
   */
  done?: 'press' | 'move' | 'ask' | 'scene' | ((canvas: CanvasFacts) => boolean);
  /** Where the result of a 'press' shows: lit up, and usable, as long as it is open. */
  opens?: string;
  /** What the card says while it is open. With its own `done`, that has to be done too. */
  then?: Pick<Stop, 'text' | 'Scene'> & Partial<Pick<Stop, 'tryIt' | 'done' | 'doneText'>>;
  /** Said when it is done, instead of "Nice!". */
  doneText?: string;
  /** What has to be on the canvas. */
  canvas?: TourCanvas;
  /** Which side the card stands on, so it doesn't cover the canvas. */
  card?: 'left' | 'right';
  /** Another look at an area that is on the map already. */
  more?: boolean;
}

interface CanvasFacts { main: boolean; printf: boolean; wired: boolean }

/** Is the canvas good enough for a stop that wants this? */
const CANVAS_READY: Record<TourCanvas, (canvas: CanvasFacts) => boolean> = {
  empty: () => true, // the learner may have started already
  main: canvas => canvas.main,
  loose: canvas => canvas.main && canvas.printf,
  wired: canvas => canvas.wired,
};

const PALETTE = '[data-tour="palette"]';
const CANVAS = '[data-tour="canvas"]';
const CODE = '[data-tour="code"]';
const paletteItem = (type: string) => `[data-tutorial="palette-item-${type}"]`;

const STOPS: Stop[] = [
  {
    title: 'Nodes', Icon: Blocks, selector: PALETTE, light: `${PALETTE}, ${CANVAS}`, Scene: ClickScene, canvas: 'empty', card: 'right',
    text: 'Each node is a piece of C. Every program starts with Main.',
    tryIt: 'Click Main!', holes: [paletteItem('main')], point: paletteItem('main'), done: canvas => canvas.main,
  },
  {
    title: 'Drag a node', Icon: Blocks, selector: PALETTE, light: `${PALETTE}, ${CANVAS}`, Scene: DragScene, canvas: 'main', card: 'right', more: true,
    text: 'You can also drag one in. Printf shows words.',
    tryIt: 'Drag Printf onto the canvas!', holes: [paletteItem('printf'), CANVAS], point: paletteItem('printf'), done: canvas => canvas.printf,
  },
  {
    title: 'Canvas', Icon: Workflow, selector: CANVAS, Scene: MoveScene, canvas: 'loose', card: 'left',
    text: 'Your workspace. Nodes can go anywhere.',
    tryIt: 'Drag Printf somewhere else!', done: 'move',
  },
  {
    title: 'Connect them', Icon: Cable, selector: CANVAS, light: `${CANVAS}, ${CODE}`, Scene: ConnectScene, canvas: 'loose', card: 'left', more: true,
    text: 'Watch the C code on the right when you connect.',
    tryIt: "Drag from Main's green dot to Printf's dot!", holes: [CANVAS], done: canvas => canvas.wired,
  },
  {
    title: 'C code', Icon: Code, selector: CODE, Scene: CodeScene, canvas: 'wired',
    text: 'Your nodes, written as real C. Only connected nodes are in it.',
  },
  {
    title: 'Canvas tools', Icon: Wrench, selector: '[data-tour="canvas-tools"]', Scene: ToolsScene, canvas: 'wired',
    text: 'Messy canvas? One click lines it up.',
    tryIt: 'Press the first button!', holes: ['[data-tour="canvas-tools"] button[title="Auto Layout"]'],
    point: '[data-tour="canvas-tools"] button[title="Auto Layout"]', done: 'press',
  },
  {
    title: 'Run', Icon: Play, selector: '[data-tutorial="run-button"]', Scene: RunScene, canvas: 'wired',
    text: 'Starts your program.',
    tryIt: 'Press Run!', done: 'press', opens: '[data-tour="terminal"]',
  },
  {
    title: 'Terminal', Icon: Terminal, selector: '[data-tour="terminal"]', Scene: TerminalScene,
    text: 'What your program prints shows up here.',
  },
  {
    title: 'Debugging', Icon: Bug, selector: '[data-tour="debug"]', Scene: BugScene,
    text: 'Things go wrong sometimes. Debugging finds out where.',
    tryIt: 'Make tea with the button above!', holes: [], done: 'scene', doneText: 'You just debugged!',
  },
  {
    title: 'Chat', Icon: MessageSquare, selector: '[data-tour="chat"]', Scene: ChatScene,
    text: 'Stuck? Ask the AI helper.',
    tryIt: 'Press Chat!', done: 'press', opens: '[data-tour="chat-window"]',
    then: {
      text: 'Switch between two AIs at the top of the chat.', Scene: AiScene,
      tryIt: 'A question is ready. Press the blue button to send it!', done: 'ask',
      doneText: "Sent! The answer can take a moment. You don't have to wait.",
    },
  },
  {
    title: 'Save, load and export', Icon: FolderOpen, selector: '[data-tour="files"]', Scene: FilesScene,
    text: 'Save before you close SeeC.',
  },
  {
    title: 'Levels', Icon: GraduationCap, selector: '[data-tutorial="levels-button"]', Scene: PathScene,
    text: 'Lessons that teach C one node at a time.',
    tryIt: 'Press Levels!', done: 'press', opens: '[data-tour="levels-window"]',
    then: { text: 'Start with Main. Each level opens the next, and you can replay any of them.', Scene: LevelsScene },
  },
  {
    title: 'Settings', Icon: Settings, selector: '[data-tour="settings"]', Scene: SettingsScene,
    text: 'Make SeeC yours.',
    tryIt: 'Press the gear!', done: 'press', opens: '[data-tour="settings-window"]',
    then: { text: 'Changes apply at once. Try one!', Scene: SettingsScene },
  },
];

/** The parts of the screen: numbered on the map and counted in the tour. */
const PARTS = STOPS.filter(stop => !stop.more);

const litSelector = (stop: Stop) => stop.light ?? stop.selector;
/** What of the page can be used at a stop: nothing, unless there is something to try. */
const holesOf = (stop: Stop) => stop.holes ?? (stop.tryIt ? [stop.selector] : []);
const SELECTORS = [...new Set(STOPS.flatMap(stop => [stop.selector, litSelector(stop), ...holesOf(stop), ...(stop.opens ? [stop.opens] : [])]))];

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

/** Where each of `selectors` is, kept up to date while panels open and the window changes size. */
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
function cardPosition(area: Area | null, width: number, height: number, side?: Stop['card']) {
  const maxLeft = window.innerWidth - width - EDGE;
  const maxTop = window.innerHeight - height - EDGE;
  if (!area) return { left: clampTo(maxLeft / 2, maxLeft), top: clampTo(maxTop / 2, maxTop) };
  const right = area.left + area.width, bottom = area.top + area.height;
  const midX = clampTo(area.left + area.width / 2 - width / 2, maxLeft);
  const midY = clampTo(area.top + area.height / 2 - height / 2, maxTop);
  if (side) return { left: side === 'left' ? EDGE : maxLeft, top: midY };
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
  /** Closes the windows a stop left open. */
  onTidy: () => void;
  /** Ends a program or debug session: the tour covers the Stop button. */
  onStopProgram: () => void;
  /** The learner sent a question in the Chat at this stop. */
  asked: boolean;
}

export function UiTour({ onOpen, onTidy, onStopProgram, asked }: UiTourProps) {
  const { tourOpen } = useTutorial();
  React.useEffect(() => { if (tourOpen) onOpen(); }, [tourOpen, onOpen]);
  return tourOpen ? <Tour onTidy={onTidy} onStopProgram={onStopProgram} asked={asked} /> : null; // unmounted when closed, so it always starts from the map
}

/** What the learner has built so far. */
const readCanvas = ({ nodes, edges }: { nodes: Node[]; edges: Edge[] }): CanvasFacts => {
  const idsOf = (type: string) => nodes.filter(node => node.type === type).map(node => node.id);
  const mains = idsOf('main'), printfs = idsOf('printf');
  return {
    main: mains.length > 0,
    printf: printfs.length > 0,
    wired: edges.some(edge => mains.includes(edge.source) && printfs.includes(edge.target)),
  };
};

const sameFacts = (a: CanvasFacts, b: CanvasFacts) =>
  a.main === b.main && a.printf === b.printf && a.wired === b.wired;

function Tour({ onTidy, onStopProgram, asked }: Omit<UiTourProps, 'onOpen'>) {
  const { levels, startLevel, closeTour, completeTour, setTourCanvas, showNodes } = useTutorial();
  const canvas = useStore(readCanvas, sameFacts);
  const flowStore = useStoreApi();
  const [index, setIndex] = React.useState(MAP);
  /** The stops the learner has been to. */
  const [visited, setVisited] = React.useState<ReadonlySet<number>>(new Set());
  /** This stop's button was pressed. */
  const [pressed, setPressed] = React.useState(false);
  /** The stops whose task is done: their Next stays unlocked. */
  const [finished, setFinished] = React.useState<ReadonlySet<number>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  const [cardSize, setCardSize] = React.useState({ width: CARD_WIDTH, height: 240 });
  const cardRef = React.useRef<HTMLElement>(null);
  const mainButtonRef = React.useRef<HTMLButtonElement>(null);
  const areas = useAreas(SELECTORS);
  const areaOf = (selector: string) => areas[SELECTORS.indexOf(selector)] ?? null;

  const stop = STOPS[index] as Stop | undefined;
  const finish = React.useCallback(() => {
    setFinished(before => {
      if (before.has(index)) return before;
      return new Set(before).add(index);
    });
  }, [index]);
  const canGoOn = !stop?.tryIt || finished.has(index);

  const resultArea = pressed && stop?.opens ? areaOf(stop.opens) : null;
  /** The stop, with what it says now. */
  const part = stop && resultArea ? { ...stop, ...stop.then } : stop;
  const area = stop ? resultArea ?? areaOf(litSelector(stop)) : null;

  const goTo = React.useCallback((next: number) => {
    setError(null);
    setPressed(false);
    setVisited(before => new Set(before).add(next));
    setIndex(next);
    if (next === FINISH) { completeTour(); play('level'); }
  }, [completeTour]);

  // A program that is still going locks the canvas. It is stopped first, so leaving can take a moment.
  const leaveTimerRef = React.useRef(0);
  React.useEffect(() => () => window.clearTimeout(leaveTimerRef.current), []);
  const leave = React.useCallback((how: () => boolean) => {
    window.clearTimeout(leaveTimerRef.current);
    onStopProgram();
    const attempt = (triesLeft: number) => {
      onTidy();
      if (how()) return;
      if (triesLeft) leaveTimerRef.current = window.setTimeout(attempt, 100, triesLeft - 1);
      else setError('The program is still running. Try again in a moment.');
    };
    attempt(30);
  }, [onTidy, onStopProgram]);
  const close = React.useCallback(() => leave(closeTour), [leave, closeTour]);

  const firstLevel = levels[0];
  const startFirstLevel = () => leave(() => Boolean(firstLevel) && startLevel(firstLevel.id));

  React.useEffect(() => { onTidy(); }, [index, onTidy]);

  // The nodes this stop is about. A program that is still running locks the canvas, so it can take a few tries.
  const prepareCanvas = useStableCallback(() => {
    if (!stop?.canvas) return true;
    if (!CANVAS_READY[stop.canvas](canvas)) return setTourCanvas(stop.canvas);
    if (stop.card === 'left') {
      const left = document.querySelector(CANVAS)?.getBoundingClientRect().left ?? 0;
      showNodes(flowStore.getState().nodes.map(node => node.id), { reserveLeftPx: Math.max(0, EDGE + CARD_WIDTH - left) });
    }
    return true;
  });
  React.useEffect(() => {
    if (prepareCanvas()) return;
    const timer = window.setInterval(() => { if (prepareCanvas()) window.clearInterval(timer); }, 150);
    return () => window.clearInterval(timer);
  }, [index, prepareCanvas]);

  // Tasks that show on the canvas or in the Chat.
  const done = part?.done;
  React.useEffect(() => {
    if (typeof done === 'function' ? done(canvas) : done === 'ask' && asked) finish();
  }, [done, canvas, asked, finish]);

  // A sound for a task that was just done, not for one done before the learner came (back) here.
  const soundRef = React.useRef({ index: MAP, canGoOn: true });
  React.useEffect(() => {
    const before = soundRef.current;
    soundRef.current = { index, canGoOn };
    if (before.index === index && !before.canGoOn && canGoOn) play('step');
  }, [index, canGoOn]);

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
    if (stop) document.querySelector(stop.point ?? stop.selector)?.scrollIntoView({ block: stop.point ? 'center' : 'nearest', inline: 'nearest' });
  }, [index, stop]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.matches('input, select, textarea');
      if (event.key === 'Escape') close();
      else if (typing) return;
      else if (event.key === 'ArrowRight' && index < FINISH) { if (canGoOn) goTo(index + 1); }
      else if (event.key === 'ArrowLeft' && index > MAP) goTo(index - 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, goTo, index, canGoOn]);

  // "Try it" with the real button, or by dragging a node.
  React.useEffect(() => {
    if (!stop) return;
    if (stop.done === 'press') {
      const target = document.querySelector(stop.point ?? stop.selector);
      const onClick = () => {
        setPressed(true);
        if (!stop.then?.done) finish();
      };
      target?.addEventListener('click', onClick);
      return () => target?.removeEventListener('click', onClick);
    }
    if (stop.done === 'move') {
      let dragging = false; // React Flow marks a node while it moves
      const onMove = () => { dragging ||= Boolean(document.querySelector('.react-flow__node.dragging')); };
      const onUp = () => { if (dragging) finish(); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
    }
  }, [stop, index, finish]);

  const holes = !stop || !area ? [] : resultArea ? [resultArea] : holesOf(stop).map(areaOf).filter(box => box !== null);
  const clipPath = holes.length
    ? `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z ${holes.map(box => `M${box.left} ${box.top}h${box.width}v${box.height}h${-box.width}Z`).join(' ')}")`
    : undefined;
  const pointArea = stop?.point && !canGoOn ? areaOf(stop.point) : null;

  const position = cardPosition(area, cardSize.width, cardSize.height, stop?.card);

  return (
    <div className="seec-tutorial">
      {/* Keeps clicks off the page, except on a "try it" button */}
      <div className={cn('fixed inset-0 z-[115]', !area && 'bg-black/45')} style={{ clipPath }} />

      {/* The map: the screen itself, each area a button */}
      {index === MAP && STOPS.map(({ title, Icon, selector, more }, i) => {
        const box = areaOf(selector);
        if (!box || more) return null;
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
          style={{ ...area, boxShadow: `0 0 0 9999px rgba(0, 0, 0, 0.68), 0 0 0 5px rgba(16, 185, 129, 0.3), 0 0 32px 6px rgba(16, 185, 129, 0.45)` }}
        >
          <span className="absolute -inset-1 rounded-xl border-2 border-emerald-400 motion-safe:animate-pulse" />
        </div>
      )}

      {/* The button to press, when it is only a part of the lit area */}
      {pointArea && (
        <div aria-hidden="true" className="pointer-events-none fixed z-[116] rounded-lg border-2 border-emerald-400 bg-[rgb(16_185_129/0.15)] motion-safe:animate-pulse" style={pointArea} />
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
                <p className="mt-0.5 text-sm leading-snug text-zinc-300">{part?.text}</p>
              </div>
            </div>
            <div className="mt-3">{part && <part.Scene onDone={finish} />}</div>
            {stop.tryIt && (
              <p className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-500/20 p-2.5 text-sm font-bold text-emerald-400">
                {canGoOn
                  ? <><Check size={16} className="shrink-0" />{part?.doneText ?? 'Nice!'}</>
                  : <><MousePointerClick size={16} className="shrink-0 motion-safe:animate-bounce" />{part?.tryIt}</>}
              </p>
            )}
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
              <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${((index + 1) / STOPS.length) * 100}%` }} />
            </div>
            <div className="mt-4 flex items-center justify-between gap-2">
              <button type="button" onClick={() => goTo(index - 1)} className={quietButton}><ArrowLeft size={15} /> Back</button>
              <button
                ref={mainButtonRef}
                type="button"
                onClick={() => goTo(index + 1)}
                disabled={!canGoOn}
                title={canGoOn ? undefined : `First: ${part?.tryIt}`}
                className={cn(primaryButton, 'disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500')}
              >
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
