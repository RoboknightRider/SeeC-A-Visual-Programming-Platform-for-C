/**
 * SeeC's app server: the web page, the C compiler, runner and debugger (over a WebSocket), and the
 * AI routes. `npm run dev` starts it together with the Python tutor server. The parts are in server/.
 */
import 'dotenv/config';
import http from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import type { WebSocketServer } from 'ws';
import { ROOT, config } from './server/config.ts';
import { startLlamaServer, stopLlamaServer } from './server/llamaServer.ts';
import { log } from './server/log.ts';
import { registerRoutes } from './server/routes.ts';
import { closeAllSessions, removeOldSessionFiles } from './server/session.ts';
import { tutorProxy } from './server/tutorProxy.ts';
import { isLocalHost, startWebSocketServer } from './server/websocket.ts';

async function serveFrontend(app: express.Express) {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
    return;
  }
  const dist = path.join(ROOT, 'dist');
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

let wss: WebSocketServer | undefined;

/** Stops every program started from here, then exits. */
function shutdown(reason: string, exitCode = 0) {
  log(`${reason}: stopping`);
  for (const stop of [stopLlamaServer, () => wss?.clients.forEach((client) => client.close(1001, 'Server shutting down')), closeAllSessions]) {
    try { stop(); } catch (error) { console.error(error); }
  }
  process.exit(exitCode);
}

function fail(error: unknown) {
  console.error(error);
  shutdown('Fatal error', 1);
}

async function start() {
  removeOldSessionFiles();
  const app = express();
  app.use((req, res, next) => {
    if (isLocalHost(req.hostname)) next();
    else res.status(403).send('Open SeeC at localhost.');
  });
  app.use(tutorProxy);
  // Above the 100kb default so long programs plus chat history are not rejected with 413.
  app.use(express.json({ limit: '1mb' }));
  registerRoutes(app);
  startLlamaServer();
  await serveFrontend(app);

  const server = http.createServer(app);
  wss = startWebSocketServer(server);
  server.listen(config.appPort, config.host, () => log(`Running on http://localhost:${config.appPort}`));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', fail); // unhandled rejections arrive here too
start().catch(fail);
