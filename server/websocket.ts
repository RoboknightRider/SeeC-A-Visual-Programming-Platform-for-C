import type http from 'http';
import { isIP } from 'net';
import { WebSocketServer } from 'ws';
import type { ClientMessage } from '../src/shared/protocol.ts';
import { startDebugging, stepDebugger } from './debugger.ts';
import { errorText, log } from './log.ts';
import { runProgram, sendInput, stopExecution } from './runner.ts';
import { closeSession, openSession, type ClientSession } from './session.ts';

/** Any website can point its own name at this computer, so a name other than localhost isn't trusted. */
export const isLocalHost = (hostname: string) => ['localhost', '[::1]'].includes(hostname) || isIP(hostname) === 4;

/** Browsers let any website open a socket to localhost: only SeeC's own page may run code here. */
function isOwnPage(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true; // not a browser
  try {
    const url = new URL(origin);
    return (url.host === host && isLocalHost(url.hostname)) || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function handleMessage(session: ClientSession, { action, data = '' }: ClientMessage) {
  if (typeof data !== 'string') throw new Error('data must be text');
  log(`Received ${action}`);
  switch (action) {
    case 'RUN_CODE': return void runProgram(session, data);
    case 'DEBUG': return void startDebugging(session, data);
    case 'DEBUG_STEP_OVER': return stepDebugger(session, 'OVER');
    case 'DEBUG_STEP_INTO': return stepDebugger(session, 'INTO');
    case 'DEBUG_STEP_OUT': return stepDebugger(session, 'OUT');
    case 'SEND_INPUT': return sendInput(session, data);
    case 'STOP_EXECUTION': return stopExecution(session);
    default: log(`⚠ Unknown action: ${action}`);
  }
}

export function startWebSocketServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: ({ origin, req }: { origin?: string; req: http.IncomingMessage }) => isOwnPage(origin, req.headers.host),
  });

  wss.on('connection', (ws) => {
    const session = openSession(ws);
    log(`✓ Client ${session.id} connected`);

    ws.on('message', (message) => {
      try {
        handleMessage(session, JSON.parse(message.toString()) as ClientMessage);
      } catch (error) {
        log(`✗ Error handling message: ${errorText(error)}`);
      }
    });
    ws.on('close', () => {
      log(`✓ Client ${session.id} disconnected`);
      closeSession(session);
    });
    ws.on('error', (error) => log(`✗ WebSocket error: ${error.message}`));
  });

  return wss;
}
