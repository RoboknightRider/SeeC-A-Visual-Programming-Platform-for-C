import { useEffect, useMemo, useRef } from 'react';
import type { ClientAction, ServerMessage, StepMode } from '../shared/protocol';
import { useStableCallback } from './useStableCallback';

/** Sent by this hook itself (as an Error) when the server can't be reached, or goes away. */
export const NOT_CONNECTED = "SeeC's server isn't connected, so the program can't run. Check that npm run dev is still running, then try again.";
export const CONNECTION_LOST = "The connection to SeeC's server was lost.";

const RECONNECT_MS = 3000;

function socketUrl(): string {
  const configured = import.meta.env.VITE_WS_URL?.trim();
  if (configured) return configured;
  return `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;
}

const debugLog = (message: string) => {
  if (import.meta.env.DEV) console.log(`[useProgramSocket] [${new Date().toISOString()}] ${message}`);
};

/** The connection to the server that compiles, runs and debugs programs. It reconnects by itself. */
export function useProgramSocket(onMessage: (message: ServerMessage) => void) {
  const socketRef = useRef<WebSocket | null>(null);
  const report = useStableCallback(onMessage);

  useEffect(() => {
    let reconnectTimer = 0;

    const connect = () => {
      const socket = new WebSocket(socketUrl());
      let wasOpen = false;
      socketRef.current = socket;
      // Events of a socket that was replaced or closed here are ignored.
      const isCurrent = () => socketRef.current === socket;

      socket.onopen = () => {
        wasOpen = true;
        debugLog('connected');
      };
      socket.onmessage = (event) => {
        if (!isCurrent()) return;
        try {
          report(JSON.parse(event.data) as ServerMessage);
        } catch (error) {
          debugLog(`error handling a message: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      socket.onclose = () => {
        if (!isCurrent()) return;
        debugLog('disconnected, trying again soon');
        socketRef.current = null;
        reconnectTimer = window.setTimeout(connect, RECONNECT_MS);
        if (wasOpen) report({ event: 'Error', text: CONNECTION_LOST });
      };
    };
    connect();

    return () => {
      window.clearTimeout(reconnectTimer);
      // Also while it's still connecting, otherwise it leaks (e.g. StrictMode remounts).
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
    };
  }, [report]);

  return useMemo(() => {
    /** False when there is no connection. */
    const send = (action: ClientAction, data?: string): boolean => {
      const socket = socketRef.current;
      if (socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify({ action, data }));
      return true;
    };
    const start = (action: ClientAction, code: string) => {
      if (!send(action, code)) report({ event: 'Error', text: NOT_CONNECTED });
    };
    return {
      runCode: (code: string) => start('RUN_CODE', code),
      startDebug: (code: string) => start('DEBUG', code),
      debugStep: (mode: StepMode) => { send(`DEBUG_STEP_${mode}`); },
      sendInput: (text: string) => { send('SEND_INPUT', text); },
      stopExecution: () => { send('STOP_EXECUTION'); },
    };
  }, [report]);
}
