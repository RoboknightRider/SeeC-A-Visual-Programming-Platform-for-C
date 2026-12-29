import http from 'http';
import type { NextFunction, Request, Response } from 'express';
import { TUTOR_OFFLINE_HEADER } from '../src/shared/ai.ts';
import { config } from './config.ts';

const isTutorPath = (path: string) => path.startsWith('/api/tutor/') || path === '/api/validate-step';

/**
 * Passes the page's tutor requests on to the Python server, so that SeeC needs only one port (for
 * example when that port is forwarded). Register it before express.json(), which would consume the
 * body. Answers are streamed as they arrive.
 */
export function tutorProxy(req: Request, res: Response, next: NextFunction) {
  if (!isTutorPath(req.path)) return next();

  const headers: http.OutgoingHttpHeaders = {};
  for (const name of ['content-type', 'content-length', 'transfer-encoding', 'accept']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  const upstream = http.request(
    { host: '127.0.0.1', port: config.tutorPort, method: req.method, path: req.originalUrl, headers },
    (answer) => {
      const type = answer.headers['content-type'];
      res.status(answer.statusCode ?? 502);
      if (type) res.setHeader('Content-Type', type);
      // Forwarding services may otherwise hold a streamed answer back until it is complete.
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      answer.on('error', () => res.destroy());
      answer.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else res.status(503).setHeader(TUTOR_OFFLINE_HEADER, '1').json({ error: 'The tutor server is not reachable.' });
  });
  // The learner stopped the answer or left the page: the tutor should stop too.
  res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
  req.pipe(upstream);
}
