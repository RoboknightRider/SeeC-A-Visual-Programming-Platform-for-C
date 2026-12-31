import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import type { AIRequest } from '../src/shared/ai.ts';
import { GEMINI_MODEL, GeminiError, askGemini, askLocalModel, geminiKey, parseAIRequest } from './aiProviders.ts';
import { SESSION_FILES_DIR, config, executable } from './config.ts';
import { errorText } from './log.ts';
import { uniqueId } from './session.ts';
import { compileC, getToolPath } from './toolchain.ts';

export function registerRoutes(app: Express) {
  const apiKey = geminiKey();

  app.get('/api/ai-status', (_req, res) => {
    res.json({ geminiConfigured: apiKey !== '', codeCheckLimit: config.localAiMinLogprob ?? 'off' });
  });

  app.post('/api/gemini', aiRoute(async (request, res) => {
    if (!apiKey) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    try {
      res.json({ text: await askGemini(apiKey, request) });
    } catch (error) {
      console.error('Gemini API Error:', error);
      const status = error instanceof GeminiError ? error.status : null;
      if (status === 404) {
        res.status(404).json({ error: `Google no longer offers the model ${GEMINI_MODEL}; set SEEC_CLOUD_MODEL in .env to a current one` });
        return;
      }
      // The usage limit and a refused key keep their status: the page has its own words for them.
      res.status(status === 429 || status === 401 || status === 403 ? status : 502).json({ error: errorText(error).trim() || 'Error connecting to Gemini API.' });
    }
  }));

  app.post('/api/local-ai', aiRoute(async (request, res) => {
    const left = new AbortController();
    res.on('close', () => { if (!res.writableFinished) left.abort(); });
    try {
      res.json(await askLocalModel(request, left.signal));
    } catch (error) {
      if (left.signal.aborted) return;
      console.error('Local AI Endpoint Error:', error);
      res.status(503).json({ error: 'Local AI model server is offline or busy.' });
    }
  }));

  app.post('/api/compile', compileOnly);
}

/** Checks the body before `answer` sees it. */
const aiRoute = (answer: (request: AIRequest, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  const request = parseAIRequest(req.body);
  if ('error' in request) res.status(400).json({ error: request.error });
  else await answer(request, res);
};

/** Whether the code compiles; the client asks before downloading it. */
async function compileOnly(req: Request, res: Response) {
  const code = req.body?.code;
  if (typeof code !== 'string') {
    res.status(400).json({ error: 'Missing or invalid `code` in request body.' });
    return;
  }
  const gccPath = getToolPath('gcc');
  if (!gccPath) {
    res.status(500).json({ error: 'GCC not found on server.' });
    return;
  }

  const dir = path.join(SESSION_FILES_DIR, 'exports');
  const base = path.join(dir, uniqueId());
  const source = `${base}.c`;
  const exe = executable(base);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(source, code);
    const { ok, output, startError } = await compileC(gccPath, source, exe);
    if (startError) res.status(500).json({ error: `Compiler spawn error: ${startError}` });
    else res.json({ ok, output });
  } catch (error) {
    res.status(500).json({ error: `Failed to compile: ${errorText(error)}` });
  } finally {
    for (const file of [source, exe]) {
      try { fs.rmSync(file, { force: true }); } catch { /* still in use: removeOldSessionFiles gets it later */ }
    }
  }
}
