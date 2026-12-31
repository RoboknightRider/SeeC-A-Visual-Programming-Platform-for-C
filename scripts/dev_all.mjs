#!/usr/bin/env node
// `npm run dev`: starts everything SeeC needs in one terminal, each line labelled:
//
//   [app]    server.ts on http://localhost:3000: the web app (Vite), the GCC compiler / runner
//            WebSocket, the AI routes, and llama-server (the local model, :8080) which it starts.
//   [tutor]  rag/rag_server.py on http://127.0.0.1:8000: the Python RAG tutor and step checks.
//
// Ctrl+C (or closing the terminal) stops all of it: Node, Python, llama-server, and any program
// or compiler still running. If the tutor server can't start, the app keeps running without it.
// Only the app: `npm run dev:app`. Only the tutor: `npm run tutor-server`.
import 'dotenv/config';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const color = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const say = (tint, text) => console.log(color(tint, `[dev] ${text}`));

const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
// Node runs each service directly (no npm / cmd.exe layer in between), so every process stays in
// one tree under this script and a tree kill reaches all of it.
// The ports server/config.ts reads from .env, with the same defaults.
const portFrom = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
const APP_PORT = portFrom('PORT', 3000);
const TUTOR_PORT = portFrom('SEEC_TUTOR_PORT', 8000);
const LLAMA_PORT = portFrom('LOCAL_AI_PORT', 8080);
const services = [
  { name: 'app', args: [TSX_CLI, 'server.ts'], port: APP_PORT, tint: 36, essential: true },                          // cyan
  { name: 'tutor', args: [path.join(ROOT, 'scripts', 'run_python.mjs'), 'rag/rag_server.py'], port: TUTOR_PORT, tint: 35, essential: false }, // magenta
];
/** Freed on shutdown: only ports that were free when this script started, so another program is never stopped. */
const ownPorts = services.map((s) => s.port);
const width = Math.max(...services.map((s) => s.name.length));

let shuttingDown = false;
const running = new Map();

function pipe(stream, label, out) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) out.write(`${label} ${line}\n`);
  });
  stream.on('end', () => { if (buffer) out.write(`${label} ${buffer}\n`); });
}

/** Whether something already listens on this local port. */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(500);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

const freePortHint = (port) => (isWindows
  ? `Get-NetTCPConnection -LocalPort ${port} -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`
  : `kill $(lsof -t -i :${port})`);

/** Kills a process and everything it started. */
function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (isWindows) {
    // Runs first thing on Ctrl+C, while the tree is still whole, so /T reaches every process in it:
    // tsx, node, python, llama-server, gcc.
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
}

/**
 * Windows: stops whatever still listens on these ports (see ownPorts), e.g. a llama-server whose
 * parent exited first on Ctrl+C, leaving it out of the tree.
 */
function killPortOwners(ports) {
  const out = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
  const pids = new Set();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i);
    if (m && ports.includes(Number(m[1])) && m[2] !== '0') pids.add(m[2]);
  }
  for (const pid of pids) spawnSync('taskkill', ['/pid', pid, '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  return pids.size;
}

async function shutdown(code = 0, reason = 'stopping everything') {
  if (shuttingDown) return;
  shuttingDown = true;
  say(33, `${reason}...`);
  for (const child of running.values()) killTree(child);
  if (!isWindows) {
    // Anything that ignored SIGTERM gets SIGKILL.
    await new Promise((r) => setTimeout(r, 1500));
    for (const child of running.values()) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  // Confirm nothing is left listening (the ports are freed a moment after the processes end).
  await new Promise((r) => setTimeout(r, 300));
  const listening = async () => { const busy = []; for (const port of ownPorts) if (await portInUse(port)) busy.push(port); return busy; };
  let left = await listening();
  if (left.length && isWindows && killPortOwners(left)) {
    await new Promise((r) => setTimeout(r, 500));
    left = await listening();
  }
  if (left.length) say(31, `still in use after stopping: port ${left.join(', ')}. Free it with: ${freePortHint(left[0])}`);
  else say(32, 'all servers stopped.');
  process.exit(code);
}

async function main() {
  if (!existsSync(TSX_CLI)) {
    say(31, 'tsx is not installed. Run `npm install` first.');
    process.exit(1);
  }
  // A server left over from an earlier run holds its port, and the new one fails to start
  // ("only one usage of each socket address"). Say which one, and how to free it.
  for (const service of services) {
    if (await portInUse(service.port)) {
      say(31, `port ${service.port} is already in use, probably by an earlier ${service.name} server that is still running.`);
      say(31, `Stop it (Ctrl+C in its terminal), or free the port with: ${freePortHint(service.port)}`);
      process.exit(1);
    }
  }

  if (await portInUse(LLAMA_PORT)) say(33, `port ${LLAMA_PORT} is used by another program, so the offline AI can't start.`);
  else ownPorts.push(LLAMA_PORT);

  say(32, `starting the app + compiler (http://localhost:${APP_PORT}) and the tutor server (http://127.0.0.1:${TUTOR_PORT}). Ctrl+C stops everything.`);
  for (const service of services) {
    const label = color(service.tint, `[${service.name.padEnd(width)}]`);
    const child = spawn(process.execPath, service.args, {
      cwd: ROOT,
      // macOS/Linux: own process group, so Ctrl+C reaches this script only and it stops each group
      // in one go. Not on Windows: there a detached child gets no console, so every console program
      // it starts (node for server.ts, python) opens a new terminal window. Sharing this console,
      // the children also see Ctrl+C; shutdown() kills each tree straight away, then anything
      // still holding a SeeC port.
      detached: !isWindows,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: useColor ? '1' : '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.set(service.name, child);
    pipe(child.stdout, label, process.stdout);
    pipe(child.stderr, label, process.stderr);
    child.on('exit', (code) => {
      running.delete(service.name);
      if (shuttingDown) return;
      if (service.essential) {
        void shutdown(code ?? 1, `the app exited (code ${code}); stopping the tutor server too`);
      } else {
        say(33, `the tutor server exited (code ${code}). The app keeps running; hints use their written text.`);
        say(33, 'Check its messages above, or run `npm run tutor-server` on its own to see why.');
      }
    });
  }
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
process.on('SIGHUP', () => void shutdown(0)); // the terminal window was closed
void main();
