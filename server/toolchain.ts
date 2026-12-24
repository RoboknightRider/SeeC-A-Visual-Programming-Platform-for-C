/** Finding GCC and GDB, and compiling with GCC. */
import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ROOT, executable } from './config.ts';
import { log, sanitizeDiagnosticText } from './log.ts';

export type Tool = 'gcc' | 'gdb';

const ENV_VARIABLES: Record<Tool, string[]> = {
  gcc: ['GCC_PATH', 'GCC_HOME', 'CC'],
  gdb: ['GDB_PATH'],
};

const isFile = (file: string) => Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isFile());

/** From the environment, then the portable copy in ./gcc, then PATH. Null when it's in none of them. */
function findTool(name: Tool): string | null {
  for (const variable of ENV_VARIABLES[name]) {
    const value = process.env[variable]?.trim();
    if (!value) continue;
    // The variable may name the program itself or the folder it's installed in.
    const found = [value, path.join(value, 'bin', executable(name)), path.join(value, executable(name))].find(isFile);
    if (found) return found;
    if (value === name) return name; // on PATH
  }

  const bundled = path.join(ROOT, 'gcc', 'bin', executable(name));
  if (isFile(bundled)) return bundled;

  try {
    execFileSync(name, ['--version'], { stdio: 'ignore' });
    return name;
  } catch {
    return null;
  }
}

const toolPaths = new Map<Tool, string | null>();

/** Looked up once, then remembered. */
export function getToolPath(name: Tool): string | null {
  if (!toolPaths.has(name)) toolPaths.set(name, findTool(name));
  return toolPaths.get(name) ?? null;
}

export interface CompileResult {
  ok: boolean;
  /** The compiler's messages, without folder names. */
  output: string;
  /** Set when GCC itself couldn't be started. */
  startError?: string;
}

/** Compiles one file. Never rejects: a compiler that can't start is reported in the result. */
export function compileC(gccPath: string, source: string, exe: string, flags: string[] = []): Promise<CompileResult> {
  return new Promise((resolve) => {
    // -lm links the math library (sqrt, pow...); Linux needs it, MinGW ignores it.
    const gcc = spawn(gccPath, [...flags, source, '-o', exe, '-lm'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    gcc.stdout.setEncoding('utf8').on('data', (text: string) => { stdout += text; });
    gcc.stderr.setEncoding('utf8').on('data', (text: string) => { stderr += text; });
    gcc.on('error', (error) => {
      log(`✗ Compiler didn't start: ${error.message}`);
      resolve({ ok: false, output: '', startError: error.message });
    });
    gcc.on('close', (code) => {
      const output = sanitizeDiagnosticText(stderr || stdout);
      log(`${code === 0 ? '✓ Compiled' : `✗ Compiler exited with code ${code}`}${output ? `:\n${output}` : ''}`);
      resolve({ ok: code === 0, output: output || (code === 0 ? '' : `exit code ${code}`) });
    });
  });
}
