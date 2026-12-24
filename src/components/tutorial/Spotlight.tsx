import React from 'react';

export type SpotState = 'none' | 'found' | 'hidden';

/** On-screen part of a target, plus the area it's clipped to (the ring's padding stays inside it). */
type Box = { left: number; top: number; width: number; height: number; clip: { left: number; top: number; right: number; bottom: number } };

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

/**
 * Rings EVERY element matching `selector` (a comma-separated selector can name several fields of
 * one node, e.g. Printf's Format String and Arguments) and follows them as the canvas pans and
 * zooms. The rest of the page is dimmed once, with a cut-out per target.
 */
export function Spotlight({ selector, onStateChange }: { selector: string | null; onStateChange: (state: SpotState) => void }) {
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
      const visible = elements.map(visibleBox).filter((b): b is Box => b !== null);

      // Palette items can sit below the fold of the scrolling sidebar.
      if (elements.length && !visible.length && !scrolled && selector.includes('palette-item-')) {
        elements[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
        scrolled = true;
      }
      const next: SpotState = visible.length ? 'found' : 'hidden';
      if (next !== stateRef.current) { stateRef.current = next; onStateChange(next); }
      const key = visible.map(b => `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)},${Math.round(b.height)}`).join('|');
      if (key !== last) {
        last = key;
        setBoxes(visible);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [selector, onStateChange]);

  if (!boxes.length) return null;
  const pad = 6;
  const padded = boxes.map(b => {
    const x = Math.max(b.left - pad, b.clip.left), y = Math.max(b.top - pad, b.clip.top);
    const right = Math.min(b.left + b.width + pad, b.clip.right), bottom = Math.min(b.top + b.height + pad, b.clip.bottom);
    return { x, y, w: right - x, h: bottom - y };
  });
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
      </svg>
      {padded.map((r, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="pointer-events-none fixed z-[90] rounded-lg border-2 border-emerald-400 transition-all duration-150"
          style={{ left: r.x, top: r.y, width: r.w, height: r.h, boxShadow: '0 0 0 4px rgba(16, 185, 129, 0.25)' }}
        >
          {i === 0 && <span className="absolute -right-1.5 -top-1.5 h-3 w-3 animate-ping rounded-full bg-emerald-400" />}
        </div>
      ))}
    </>
  );
}
