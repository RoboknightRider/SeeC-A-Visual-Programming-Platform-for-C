import { useCallback, useInsertionEffect, useRef } from 'react';

/**
 * A function that never changes identity but always runs the latest `callback`. For event handlers
 * passed to memoised components or registered once; don't call it while rendering.
 */
export function useStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(callback);
  useInsertionEffect(() => { latest.current = callback; });
  return useCallback((...args: Args) => latest.current(...args), []);
}
