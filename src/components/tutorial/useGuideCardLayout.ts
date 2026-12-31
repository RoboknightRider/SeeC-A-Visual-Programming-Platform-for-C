/**
 * Position and size of the tutorial guide card: drag to move, drag an edge or corner to
 * resize, arrow keys on the handles, double-click the header to reset. The card floats over the
 * whole window (palette, code panel, terminal), is remembered per browser (localStorage), and is
 * kept on-screen when the window changes size.
 *
 * Coordinates are window (viewport) pixels. Until the learner moves it, the card sits at the
 * top-left of the canvas area, which the probe (an invisible element filling the canvas) measures.
 */
import React from 'react';
import { TEXT_SCALES, useSetting } from '../../services/settings';
import { clamp } from '../../lib/drag';
import { readJson, writeJson } from '../../lib/storage';

interface CardLayout {
  x: number;
  y: number;
  w: number;
  /** null = height follows the content (capped by the window height). */
  h: number | null;
}

type DragMode = 'move' | 'e' | 's' | 'se';

// v2: window coordinates. v1 positions were relative to the canvas, so they aren't reused.
const STORAGE_KEY = 'seec_tutorial_card_layout_v2';
const DEFAULT_W = 320;
const DEFAULT_OFFSET = 12; // from the canvas's top-left corner
const MIN_W = 260;
const MIN_H = 180;
const MARGIN = 6;
const KEY_STEP = 16;

function loadLayout(): CardLayout | null {
  const saved = readJson(STORAGE_KEY);
  const valid = saved && [saved.x, saved.y, saved.w].every(Number.isFinite) && (saved.h === null || Number.isFinite(saved.h));
  return valid ? { x: saved.x, y: saved.y, w: saved.w, h: saved.h } : null;
}

const saveLayout = (layout: CardLayout | null) => writeJson(STORAGE_KEY, layout);

interface Size { width: number; height: number }
/** The canvas area in window coordinates. */
interface CanvasRect { left: number; top: number; width: number; height: number }

const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

/** Keeps the card at least MIN size and fully inside the window. */
function clampLayout(layout: CardLayout, view: Size, renderedHeight: number): CardLayout {
  const maxW = Math.max(MIN_W, view.width - 2 * MARGIN);
  const maxH = Math.max(MIN_H, view.height - 2 * MARGIN);
  const w = clamp(layout.w, MIN_W, maxW);
  const h = layout.h === null ? null : clamp(layout.h, MIN_H, maxH);
  const height = h ?? Math.min(renderedHeight, maxH);
  return {
    x: clamp(layout.x, MARGIN, view.width - w - MARGIN),
    y: clamp(layout.y, MARGIN, view.height - height - MARGIN),
    w,
    h,
  };
}

/** For resizing: grow only up to the window edge, so the card's position never moves. */
function capToEdges(layout: CardLayout, view: Size): CardLayout {
  return {
    ...layout,
    w: Math.min(layout.w, view.width - layout.x - MARGIN),
    h: layout.h === null ? null : Math.min(layout.h, view.height - layout.y - MARGIN),
  };
}

export type GuideCardLayout = ReturnType<typeof useGuideCardLayout>;

export function useGuideCardLayout() {
  const scale = TEXT_SCALES[useSetting('guideSize')];
  const probeRef = React.useRef<HTMLDivElement>(null); // fills the canvas area; measures it
  const cardRef = React.useRef<HTMLElement>(null);
  const [saved, setSaved] = React.useState<CardLayout | null>(loadLayout); // null = default spot
  const [view, setView] = React.useState<Size>(windowSize);
  const [canvas, setCanvas] = React.useState<CanvasRect | null>(null);

  React.useEffect(() => {
    const probe = probeRef.current;
    const measure = () => {
      setView(windowSize());
      if (!probe) return;
      const r = probe.getBoundingClientRect();
      setCanvas(prev => (prev && prev.left === r.left && prev.top === r.top && prev.width === r.width && prev.height === r.height
        ? prev : { left: r.left, top: r.top, width: r.width, height: r.height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (probe) observer.observe(probe);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const renderedHeight = () => cardRef.current?.offsetHeight ?? 240;
  const fallback: CardLayout = {
    x: (canvas?.left ?? 0) + DEFAULT_OFFSET, y: (canvas?.top ?? 0) + DEFAULT_OFFSET, w: DEFAULT_W * scale, h: null,
  };
  const effective = clampLayout(saved ?? fallback, view, renderedHeight());
  const effectiveRef = React.useRef(effective);
  effectiveRef.current = effective;

  const commit = React.useCallback((next: CardLayout) => {
    const clamped = clampLayout(next, windowSize(), renderedHeight());
    setSaved(clamped);
    saveLayout(clamped);
  }, []);

  /** Pointer handler for the header (mode 'move') and the resize handles. */
  const startDrag = React.useCallback((event: React.PointerEvent<HTMLElement>, mode: DragMode) => {
    if (event.button !== 0) return;
    // Buttons inside the header keep working as buttons.
    if (mode === 'move' && (event.target as HTMLElement).closest('button:not([data-drag-handle])')) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const start = { ...effectiveRef.current, h: effectiveRef.current.h ?? renderedHeight(), px: event.clientX, py: event.clientY };
    const keepAutoHeight = mode === 'move' || mode === 'e' ? effectiveRef.current.h === null : false;
    handle.setPointerCapture(event.pointerId);

    const toLayout = (dx: number, dy: number): CardLayout => mode === 'move'
      ? { x: start.x + dx, y: start.y + dy, w: start.w, h: keepAutoHeight ? null : start.h }
      : capToEdges({
          x: start.x,
          y: start.y,
          w: mode === 's' ? start.w : start.w + dx,
          h: mode === 'e' ? (keepAutoHeight ? null : start.h) : start.h + dy,
        }, windowSize());
    let moved = false; // a click must not pin the card to where it happens to be
    const onMove = (ev: PointerEvent) => {
      moved = true;
      setSaved(clampLayout(toLayout(ev.clientX - start.px, ev.clientY - start.py), windowSize(), renderedHeight()));
    };
    const onEnd = (ev: PointerEvent) => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      if (moved) commit(toLayout(ev.clientX - start.px, ev.clientY - start.py));
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  }, [commit]);

  /** Arrow keys: move (grip) or resize (corner handle). Shift = bigger steps. */
  const onHandleKeyDown = React.useCallback((event: React.KeyboardEvent, mode: 'move' | 'se') => {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta) return;
    event.preventDefault();
    const current = effectiveRef.current;
    const view = windowSize();
    const next = clampLayout(mode === 'move'
      ? { ...current, x: current.x + delta[0], y: current.y + delta[1] }
      : capToEdges({ ...current, w: current.w + delta[0], h: (current.h ?? renderedHeight()) + delta[1] }, view),
    view, renderedHeight());
    effectiveRef.current = next; // key repeats faster than a render still all count
    setSaved(next);
    saveLayout(next);
  }, []);

  /** Back to the top-left of the canvas, at the default size. */
  const reset = React.useCallback(() => { setSaved(null); saveLayout(null); }, []);

  const style = {
    '--guide-scale': scale, // the card isn't inside the workspace, so it can't inherit this
    left: effective.x,
    top: effective.y,
    width: effective.w,
    height: effective.h ?? undefined,
    maxHeight: view.height - effective.y - MARGIN,
  } as React.CSSProperties;

  return { probeRef, cardRef, layout: effective, canvas, style, startDrag, onHandleKeyDown, reset };
}
