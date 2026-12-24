import type React from 'react';
import { useState } from 'react';
import { clamp, trackDrag } from '../lib/drag';
import { useStableCallback } from './useStableCallback';

/** The width of a side panel and the handler for its drag handle, which is on its `handle` side. */
export function usePanelWidth({ initial, min, max, handle }: { initial: number; min: number; max: number; handle: 'left' | 'right' }) {
  const [width, setWidth] = useState(initial);
  const startResize = useStableCallback((event: React.PointerEvent) => {
    trackDrag(event, dx => setWidth(clamp(width + (handle === 'right' ? dx : -dx), min, max)));
  });
  return [width, startResize] as const;
}
