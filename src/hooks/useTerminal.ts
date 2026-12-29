import { useCallback, useMemo, useRef, useState } from 'react';
import { getTimestamp } from '../lib/utils';
import type { ServerEvent } from '../shared/protocol';

type LogKind = Exclude<ServerEvent, 'Variables'>;

/** Keeps long-running/looping programs from growing the terminal (and its re-render cost) without bound. */
const MAX_LINES = 2000;
/** Safety cap on what is sent to the AI; errors are almost always at the end of the log. */
const MAX_AI_LINES = 200;

/** Status lines written when a Run or Debug starts. */
export const RUN_STARTED = 'Starting execution via WebSocket...';
export const DEBUG_STARTED = 'Spawning GDB Environment (-g -O0)...';

/** A line's first characters say what it is (TerminalPanel colours it by them). */
const PREFIXES: Record<LogKind, string> = { Status: '', Error: '! ', Outputs: '> ' };

/** The log with a message added. `continues`: it goes on where the last line of output stopped. */
function appendMessage(lines: string[], type: LogKind, message: string, continues: boolean): string[] {
  const added = message.replace(/\r\n?/g, '\n').split('\n').map(line => PREFIXES[type] + line);
  const kept = lines.slice(-MAX_LINES);
  if (continues && kept.length) kept[kept.length - 1] += added.shift()!.slice(PREFIXES[type].length);
  return kept.concat(added).slice(-MAX_LINES);
}

/** What the latest Run or Debug logged, for the AI. */
export function lastRunLog(lines: string[]): string {
  const start = lines.map(line => line.endsWith(RUN_STARTED) || line.endsWith(DEBUG_STARTED)).lastIndexOf(true);
  // No run in the (trimmed) history: the whole log.
  return lines.slice(Math.max(0, start)).slice(-MAX_AI_LINES).join('\n');
}

export type Terminal = ReturnType<typeof useTerminal>;

/** The terminal panel's contents. Its functions never change identity. */
export function useTerminal() {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [hasError, setHasError] = useState(false);
  const lastTypeRef = useRef<LogKind | null>(null);

  const log = useCallback((type: LogKind, message: string) => {
    if (!message) return;
    const continues = type === 'Outputs' && lastTypeRef.current === 'Outputs';
    lastTypeRef.current = type;
    setLines(previous => appendMessage(previous, type, message, continues));
    if (type === 'Error') setHasError(true);
  }, []);

  /** A message from the app itself, with the time. */
  const logTimed = useCallback((type: LogKind, message: string) => log(type, `[${getTimestamp()}] ${message}`), [log]);
  const clearError = useCallback(() => setHasError(false), []);
  const clear = useCallback(() => {
    setLines([]);
    setHasError(false);
  }, []);

  return useMemo(
    () => ({ open, setOpen, lines, hasError, log, logTimed, clear, clearError }),
    [open, lines, hasError, log, logTimed, clear, clearError],
  );
}
