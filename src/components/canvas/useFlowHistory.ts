import { useCallback, useEffect, useRef } from 'react';
import type { FlowSnapshot } from './flowData';

const HISTORY_LIMIT = 50;

/**
 * Undo and redo. Call `record` just before a change. `flow` is the canvas as drawn now, `getFlow`
 * reads the latest, and `apply` puts a snapshot on the canvas.
 */
export function useFlowHistory(flow: FlowSnapshot, getFlow: () => FlowSnapshot, apply: (flow: FlowSnapshot) => void) {
  // Snapshots are kept as JSON: they can't be changed by accident and are quick to compare.
  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  /** The last recorded state while its change is still under way: one edit reports itself more than once. */
  const pending = useRef<string | null>(null);
  const isApplying = useRef(false);

  useEffect(() => { pending.current = null; }, [flow.nodes, flow.edges]);

  const takeSnapshot = useCallback(() => {
    const { nodes, edges } = getFlow();
    return JSON.stringify({ nodes, edges });
  }, [getFlow]);

  const record = useCallback(() => {
    if (isApplying.current) return;
    const snapshot = takeSnapshot();
    if (snapshot === pending.current) return;
    past.current = [...past.current, snapshot].slice(-HISTORY_LIMIT);
    future.current = [];
    pending.current = snapshot;
  }, [takeSnapshot]);

  /** Takes the newest snapshot of one list and leaves the current state on the other. */
  const travel = useCallback((from: string[], to: string[]) => {
    const snapshot = from.pop();
    if (!snapshot) return;
    to.push(takeSnapshot());
    pending.current = null;
    isApplying.current = true;
    apply(JSON.parse(snapshot) as FlowSnapshot);
    setTimeout(() => { isApplying.current = false; }, 0);
  }, [apply, takeSnapshot]);

  const undo = useCallback(() => travel(past.current, future.current), [travel]);
  const redo = useCallback(() => travel(future.current, past.current), [travel]);
  return { record, undo, redo };
}
