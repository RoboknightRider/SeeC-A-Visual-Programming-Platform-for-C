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

export const config = {
  /** Only this computer by default: the server compiles and runs whatever C it is sent. */
  host: process.env.HOST?.trim() || '127.0.0.1',
  appPort: positiveNumber('PORT', 3000),
  wsPath: process.env.WS_PATH?.trim() || '/ws',
  localAiPort: positiveNumber('LOCAL_AI_PORT', 8080),
  localAiContextSize: Math.max(1024, positiveNumber('LOCAL_AI_CONTEXT_SIZE', 4096)),
};
