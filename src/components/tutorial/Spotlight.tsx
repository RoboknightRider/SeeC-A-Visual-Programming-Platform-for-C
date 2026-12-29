import React from 'react';
import { cn } from '../../lib/utils';
import type { Wire } from './validation';

export type SpotState = 'none' | 'found' | 'hidden';

/** On-screen part of a target, plus the area it's clipped to (the ring's padding stays inside it). */
type Box = { left: number; top: number; width: number; height: number; clip: { left: number; top: number; right: number; bottom: number }; /** Which end of the connection it is. */ end?: 'from' | 'to' };

/**
 * Measures the part of an element that is actually on screen: cut by every ancestor that clips its
 * content (the canvas, the scrolling palette), so a ring never spills over neighbouring panels when
 * a node is zoomed large or half outside the canvas. Remembers each element's clipping ancestors.
 */
function createVisibleBox() {
  const clippers = new WeakMap<Element, Element[]>();
  const clippingAncestors = (el: Element) => {
    let list = clippers.get(el);
    if (!list) {
      list = [];
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') list.push(a);
      }
      clippers.set(el, list);
    }
    return list;
  };
  return (el: Element): Box | null => {
    const b = el.getBoundingClientRect();
    const clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    for (const a of clippingAncestors(el)) {
      const c = a.getBoundingClientRect();
      clip.left = Math.max(clip.left, c.left); clip.top = Math.max(clip.top, c.top);
      clip.right = Math.min(clip.right, c.right); clip.bottom = Math.min(clip.bottom, c.bottom);
    }
    const left = Math.max(b.left, clip.left), top = Math.max(b.top, clip.top);
    const right = Math.min(b.right, clip.right), bottom = Math.min(b.bottom, clip.bottom);
    return right - left > 2 && bottom - top > 2 ? { left, top, width: right - left, height: bottom - top, clip } : null;
  };
}

/** Clear of the arrow and of the other label. */
function labelPlace(end: 'from' | 'to', from?: Ring, to?: Ring) {
  // Side by side: the arrow runs between them, so the labels go below and above.
  if (from && to && Math.abs(from.x - to.x) >= 60) return end === 'from' ? 'top-full left-0 mt-2' : 'bottom-full left-0 mb-2';
  const close = from && to && Math.abs(from.y - to.y) < 28;
  return cn('top-1/2 -translate-y-1/2', close && end === 'to' ? 'right-full mr-2.5' : 'left-full ml-2.5');
}

type Ring = { x: number; y: number; w: number; h: number };

/** From the edge of one ring to the edge of the other; nothing when they (almost) touch. */
function WireArrow({ from, to }: { from: Ring; to: Ring }) {
  const start = { x: from.x + from.w / 2, y: from.y + from.h / 2 }, end = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const trimStart = Math.max(from.w, from.h) / 2 + 4, trimEnd = Math.max(to.w, to.h) / 2 + 12;
  if (length < trimStart + trimEnd + 10) return null;
  const at = (distance: number) => `${start.x + (dx * distance) / length} ${start.y + (dy * distance) / length}`;
  return (
    <>
      <defs>
        <marker id="seec-wire-arrow" viewBox="0 0 10 10" refX="3" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto">
          <path d="M0 0L10 5L0 10z" className="fill-emerald-400" />
        </marker>
      </defs>
      <path
        d={`M${at(trimStart)}L${at(length - trimEnd)}`}
        className="seec-wire-hint fill-none stroke-emerald-400"
        strokeWidth="3" strokeLinecap="round" strokeDasharray="2 9" markerEnd="url(#seec-wire-arrow)"
      />
    </>
  );
}

/**
 * Rings EVERY element matching `selector` (a comma-separated selector can name several fields of
 * one node, e.g. Printf's Format String and Arguments) and follows them as the canvas pans and
 * zooms. The rest of the page is dimmed once, with a cut-out per target. For a connection (`wire`)
 * the two ends are labelled and an arrow runs from the first to the second.
 */
export function Spotlight({ selector, wire = null, onStateChange }: {
  selector: string | null;
  wire?: Wire | null;
  onStateChange: (state: SpotState) => void;
}) {
  const [boxes, setBoxes] = React.useState<Box[]>([]);
  const stateRef = React.useRef<SpotState>('none');

  React.useEffect(() => {
    setBoxes([]);
    if (!selector) { stateRef.current = 'none'; onStateChange('none'); return; }

    let frame = 0;
    let scrolled = false;
    let last = '';
    const visibleBox = createVisibleBox();
    const tick = () => {
      let elements: Element[] = [];
      try { elements = [...document.querySelectorAll(selector)]; } catch { elements = []; }
      const visible = elements.flatMap(el => {
        const box = visibleBox(el);
        return box ? [wire ? { ...box, end: el.matches(wire.from) ? 'from' as const : 'to' as const } : box] : [];
      });

      // Palette items can sit below the fold of the scrolling sidebar.
      if (elements.length && !visible.length && !scrolled && selector.includes('palette-item-')) {
        elements[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
        scrolled = true;
      }
      const next: SpotState = visible.length >= (wire ? 2 : 1) ? 'found' : 'hidden';
      if (next !== stateRef.current) { stateRef.current = next; onStateChange(next); }
      const key = visible.map(b => `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)},${Math.round(b.height)},${b.end}`).join('|');
      if (key !== last) {
        last = key;
        setBoxes(visible);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [selector, wire, onStateChange]);

  if (!boxes.length) return null;
  const pad = 6;
  const padded = boxes.map(b => {
    const x = Math.max(b.left - pad, b.clip.left), y = Math.max(b.top - pad, b.clip.top);
    const right = Math.min(b.left + b.width + pad, b.clip.right), bottom = Math.min(b.top + b.height + pad, b.clip.bottom);
    return { x, y, w: right - x, h: bottom - y, end: b.end };
  });
  const from = padded.find(r => r.end === 'from'), to = padded.find(r => r.end === 'to');
  return (
    <>
      <svg aria-hidden="true" className="pointer-events-none fixed inset-0 z-[90] h-full w-full">
        <defs>
          <mask id="seec-spotlight-mask">
            <rect width="100%" height="100%" fill="white" />
            {padded.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx="8" fill="black" />)}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(0, 0, 0, 0.18)" mask="url(#seec-spotlight-mask)" />
        {from && to && <WireArrow from={from} to={to} />}
      </svg>
      {padded.map((r, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="pointer-events-none fixed z-[90] rounded-lg border-2 border-emerald-400 transition-all duration-150"
          style={{ left: r.x, top: r.y, width: r.w, height: r.h, boxShadow: '0 0 0 4px rgba(16, 185, 129, 0.25)' }}
        >
          {(i === 0 || r.end) && <span className="absolute -right-1.5 -top-1.5 h-3 w-3 animate-ping rounded-full bg-emerald-400" />}
          {r.end && (
            <span className={cn(
              'absolute whitespace-nowrap rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white shadow-lg',
              labelPlace(r.end, from, to),
            )}>
              {r.end === 'from' ? '1. Drag from here' : '2. Drop here'}
            </span>
          )}
        </div>
      ))}
    </>
  );
}
