import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunResult } from '../components/tutorial/types';
import { isRunnable } from '../services/codeGenerator';
import { crashReason } from '../services/tutor/explain';
import { INPUT_CALL_RE, PROGRAM_STARTED_STATUS, type DebugFrame, type ServerMessage, type StepMode } from '../shared/protocol';
import { CONNECTION_LOST, NOT_CONNECTED, useProgramSocket } from './useProgramSocket';
import { useStableCallback } from './useStableCallback';
import { DEBUG_STARTED, RUN_STARTED, type Terminal } from './useTerminal';

export type RunState = 'idle' | 'running' | 'debugging';

// From their start: what the program itself prints to stderr arrives as an error too.
const COMPILE_FAILED_RE = /^(Compilation error|Compiler error|GCC not found)/;
/** Errors after which nothing is running any more, so the Run and Debug buttons come back. */
const RUN_ENDED_RE = /^(Compilation error:|Debug compilation error:|Compiler error:|Process error:|Internal error:|Debug error:|GDB runtime error:|No active debug session running|(GCC|GDB) not found\.)/;
/** Statuses that end a run or a debug session. */
const FINISHED_RE = /process exited with code|Execution stopped by user\.|Debug session stopped\./i;
/** A running program that reads input and has printed nothing for this long is almost certainly
 *  stopped at that call, waiting for the learner to type. */
const INPUT_IDLE_MS = 500;

/** Notices when a running program has gone quiet although it reads input. */
function useInputWatch() {
  const [waiting, setWaiting] = useState(false);
  const watch = useRef({ readsInput: false, started: false, timer: 0 });

  /** Output (or input) just happened: not waiting now, but maybe soon. */
  const rearm = useCallback(() => {
    window.clearTimeout(watch.current.timer);
    setWaiting(false);
    const { readsInput, started } = watch.current;
    if (readsInput && started) watch.current.timer = window.setTimeout(() => setWaiting(true), INPUT_IDLE_MS);
  }, []);

  const reset = useCallback((readsInput = false) => {
    window.clearTimeout(watch.current.timer);
    watch.current = { readsInput, started: false, timer: 0 };
    setWaiting(false);
  }, []);

  /** Compiling is over: the program itself is running from here on. */
  const programStarted = useCallback(() => {
    watch.current.started = true;
    rearm();
  }, [rearm]);

  useEffect(() => () => window.clearTimeout(watch.current.timer), []);
  return { waiting, rearm, reset, programStarted };
}

/** Running and debugging `code`. What happens is written in the terminal. */
export function useProgramRunner({ code, terminal, onRunFinished }: {
  code: string;
  terminal: Terminal;
  /** A Run (not a debug session) ended by itself, or didn't compile. */
  onRunFinished: (result: RunResult) => void;
}) {
  const [state, setState] = useState<RunState>('idle');
  const [debugLine, setDebugLine] = useState<number | null>(null);
  /** The variables at the last pause. */
  const [debugFrame, setDebugFrame] = useState<DebugFrame | null>(null);
  const [debuggerWaiting, setDebuggerWaiting] = useState(false);
  const inputWatch = useInputWatch();
  /** The current Run's output so far; null when no Run is going on. */
  const runOutputRef = useRef<string | null>(null);

  const finish = () => {
    runOutputRef.current = null;
    inputWatch.reset();
    setState('idle');
    setDebugLine(null);
    setDebugFrame(null);
    setDebuggerWaiting(false);
  };

  const handleError = (text: string) => {
    if (text === CONNECTION_LOST && state === 'idle') return; // nothing was interrupted
    terminal.log('Error', text);
    inputWatch.rearm();
    if (runOutputRef.current !== null && COMPILE_FAILED_RE.test(text)) {
      onRunFinished({ exitCode: null, output: runOutputRef.current, compileError: true, errorText: text });
    }
    if (text === CONNECTION_LOST || text === NOT_CONNECTED || RUN_ENDED_RE.test(text)) finish();
  };

  const handleStatus = (text: string) => {
    const [, debugState, line] = text.match(/^(Paused|Waiting for input) at line (\d+)/) ?? [];
    if (debugState !== 'Paused') terminal.log('Status', text); // every step would fill the terminal
    if (debugState) {
      setState('debugging');
      setDebugLine(Number(line));
      setDebuggerWaiting(debugState === 'Waiting for input');
    } else if (text === PROGRAM_STARTED_STATUS) {
      inputWatch.programStarted();
    } else if (FINISHED_RE.test(text)) {
      // Capital P: a normal run. Debug sessions report "Debug process exited ...".
      const exited = text.match(/\bProcess exited with code (-?\d+)/);
      const crash = exited && crashReason(Number(exited[1]));
      // As an error, so the terminal offers Explain and the Chat hears about it.
      if (crash) terminal.log('Error', `The program crashed because ${crash}.`);
      if (runOutputRef.current !== null && exited) {
        onRunFinished({ exitCode: Number(exited[1]), output: runOutputRef.current, compileError: false });
      }
      finish();
    }
  };

  const socket = useProgramSocket(({ event, text }: ServerMessage) => {
    if (!text) return;
    if (event === 'Error') return handleError(text);
    if (event === 'Status') return handleStatus(text);
    if (event === 'Variables') return setDebugFrame(JSON.parse(text) as DebugFrame);
    terminal.log('Outputs', text);
    inputWatch.rearm();
    if (runOutputRef.current !== null) runOutputRef.current += text;
  });

  const start = (nextState: RunState, startedText: string, noMainText: string): boolean => {
    terminal.setOpen(true);
    if (!isRunnable(code)) {
      terminal.logTimed('Error', noMainText);
      return false;
    }
    finish(); // whatever was still going on is replaced
    setState(nextState);
    terminal.clearError();
    terminal.logTimed('Status', startedText);
    return true;
  };

  const run = useStableCallback(() => {
    if (!start('running', RUN_STARTED, "Error: Please add a 'Main' node to your flow before running.")) return;
    runOutputRef.current = '';
    inputWatch.reset(INPUT_CALL_RE.test(code));
    socket.runCode(code);
  });

  const debug = useStableCallback(() => {
    if (!start('debugging', DEBUG_STARTED, "Error: Cannot initialize Debug Mode without an active 'Main' node.")) return;
    socket.startDebug(code);
  });

  /** Stepping is blocked while the program waits for input. */
  const step = useStableCallback((mode: StepMode) => {
    if (!debuggerWaiting) socket.debugStep(mode);
  });

  const stop = useStableCallback(() => {
    if (state === 'debugging') {
      socket.stopExecution();
      finish();
    } else {
      terminal.logTimed('Status', 'Stop requested...');
      socket.stopExecution();
    }
  });

  // Only a running program that reads input (or the debugger) can take it.
  const acceptsInput = state === 'debugging' || (state === 'running' && INPUT_CALL_RE.test(code));

  /** An empty line counts: "Press Enter to continue" waits for just that. */
  const submitInput = useStableCallback((text: string) => {
    if (!acceptsInput) return;
    // Echoed with its Enter, so the program's next output starts on a new line (as in a real terminal).
    terminal.log('Outputs', `${text}\n`);
    socket.sendInput(text);
    inputWatch.rearm(); // it may ask again (a loop, a second scanf)
  });

  /** Run, with input the program gets as soon as it starts (the server holds it until then). */
  const runWithInput = useStableCallback((input: string = '') => {
    run();
    if (!input.trim()) return;
    const lines = input.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    terminal.log('Status', `Program input from the step: ${lines.join(' | ')}`);
    lines.forEach(line => socket.sendInput(line));
  });

  return {
    state, debugLine, debugFrame, acceptsInput, waitingForInput: inputWatch.waiting || debuggerWaiting,
    run, runWithInput, debug, step, stop, submitInput,
  };
}
