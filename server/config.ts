import path from 'path';
import { fileURLToPath } from 'url';

/** The repository root: everything the server reads or writes is below it. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SESSION_FILES_DIR = path.join(ROOT, 'SessionFiles');

/** Adds `.exe` on Windows. */
export const executable = (file: string) => (process.platform === 'win32' ? `${file}.exe` : file);

function positiveNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]?.trim());
  return parsed > 0 ? parsed : fallback;
}

/** Same default as rag/llm.py, which explains it. */
const DEFAULT_MIN_LOGPROB = -0.030;

/** At or below this, the code in a local answer is likely wrong; null when SEEC_LOCAL_MIN_LOGPROB is "off". */
function minLogprob(): number | null {
  const value = process.env.SEEC_LOCAL_MIN_LOGPROB?.trim().toLowerCase();
  if (value === 'off') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed < 0 ? parsed : DEFAULT_MIN_LOGPROB;
}

export const config = {
  /** Only this computer by default: the server compiles and runs whatever C it is sent. */
  host: process.env.HOST?.trim() || '127.0.0.1',
  appPort: positiveNumber('PORT', 3000),
  wsPath: process.env.WS_PATH?.trim() || '/ws',
  /** The Python tutor server (rag/rag_server.py). */
  tutorPort: positiveNumber('SEEC_TUTOR_PORT', 8000),
  localAiPort: positiveNumber('LOCAL_AI_PORT', 8080),
  localAiContextSize: Math.max(1024, positiveNumber('LOCAL_AI_CONTEXT_SIZE', 4096)),
  localAiMinLogprob: minLogprob(),
};
