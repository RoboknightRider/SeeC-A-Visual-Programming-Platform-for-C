import type React from 'react';

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(max, min), Math.max(min, value));

/** Follows the pointer from a pointerdown until it's released: `onMove` gets the distance dragged. */
export function trackDrag(event: React.PointerEvent, onMove: (dx: number, dy: number) => void, onEnd?: () => void) {
  event.preventDefault();
  event.stopPropagation();
  const { clientX, clientY } = event;
  const move = (e: PointerEvent) => onMove(e.clientX - clientX, e.clientY - clientY);
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    onEnd?.();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}
