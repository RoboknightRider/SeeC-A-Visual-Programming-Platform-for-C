import { useCallback, useEffect, useRef, useState } from 'react';

const FEEDBACK_MS = 1500;

/** Copies text; `copied` is true for a moment afterwards, for the button to show. */
export function useCopy(): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback((text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), FEEDBACK_MS);
    }).catch(error => console.error('Failed to copy:', error));
  }, []);
  return [copied, copy];
}
