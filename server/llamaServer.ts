/** The llama-server process that serves the local model (also used by the Python tutor server). */
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ROOT, config } from './config.ts';
import { log } from './log.ts';

const EXECUTABLE = path.join(ROOT, 'bin', 'llama-server.exe');
const MODEL = path.join(ROOT, 'models', 'seec-tutor.gguf');

let llama: ChildProcess | null = null;

export function startLlamaServer() {
  for (const file of [EXECUTABLE, MODEL]) {
    if (fs.existsSync(file)) continue;
    console.warn(`[Local AI] ${file} not found. Local AI fallback will be disabled.`);
    return;
  }

  const child = spawn(EXECUTABLE, [
    '-m', MODEL,
    '--port', String(config.localAiPort),
    '-c', String(config.localAiContextSize),
    // One request at a time. llama-server's default of 4 parallel slots reserves context memory for
    // all 4, which on a low-RAM laptop pushes the model out of memory, and splits a small CPU between
    // requests. One slot also lets every request reuse the same cached prompt prefix.
    '-np', '1',
    '--threads', '4',
    // Its log is not shown. Not 'pipe': nobody would read it, and once the pipe is full
    // llama-server would hang on its next log line.
  ], { stdio: 'ignore', windowsHide: true });
  llama = child;

  log(`[Local AI] llama-server started (pid ${child.pid})`);
  child.on('error', (error) => {
    console.error('[Local AI] llama-server process error:', error.message);
    llama = null;
  });
  child.on('close', (code) => {
    log(`[Local AI] Process exited with code ${code}`);
    llama = null;
  });
}

export function stopLlamaServer() {
  llama?.kill();
  llama = null;
}

export function llamaStatus() {
  const executableExists = fs.existsSync(EXECUTABLE);
  const modelExists = fs.existsSync(MODEL);
  return { executableExists, modelExists, processRunning: llama !== null, available: executableExists && modelExists };
}
