// Runs the API server (with file watching) and the Vite dev server together.
// PORT (if set, e.g. by a preview tool) is the port the browser uses, i.e. Vite.
// API_PORT is the internal API port that Vite proxies /api to.
//
// If either port is taken, or either process dies, this stops everything and
// says why, instead of leaving half a dev server running.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const webPort = Number(process.env.PORT ?? 5173);
const apiPort = Number(process.env.API_PORT ?? 8787);

/** Resolves true if nothing is listening on the port (any interface). */
function portFree(port) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port);
  });
}

function fail(lines) {
  console.error(`\n\x1b[31mwattska dev: ${lines[0]}\x1b[0m`);
  for (const l of lines.slice(1)) console.error(`  ${l}`);
  console.error('');
  process.exit(1);
}

const busy = [];
if (!(await portFree(webPort))) busy.push(`${webPort} (web app)`);
if (!(await portFree(apiPort))) busy.push(`${apiPort} (API server)`);
if (busy.length) {
  fail([
    `port ${busy.join(' and ')} already in use.`,
    'Another `npm run dev`, a preview, or the e2e tests may still be running.',
    `Find it with:  ss -ltnp 'sport = :${webPort}' or 'sport = :${apiPort}'`,
    'Or pick other ports:  PORT=5174 API_PORT=8788 npm run dev',
  ]);
}

const procs = new Map();
let stopping = false;

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs.values()) if (p.exitCode == null) p.kill('SIGTERM');
  // Give children a moment to exit cleanly.
  setTimeout(() => process.exit(code), 300).unref();
}

function start(name, cmd, args, opts) {
  const p = spawn(cmd, args, { stdio: 'inherit', ...opts });
  procs.set(name, p);
  p.on('error', (e) => {
    console.error(`\n\x1b[31mwattska dev: could not start the ${name}: ${e.message}\x1b[0m\n`);
    stopAll(1);
  });
  p.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(
      `\n\x1b[31mwattska dev: the ${name} stopped (${signal ?? `exit code ${code}`}); stopping the rest.\x1b[0m` +
        '\n  Scroll up for its error message.\n',
    );
    stopAll(code || 1);
  });
}

start(
  'API server',
  process.execPath,
  ['--watch-path=apps/server/src', '--watch-path=packages', 'apps/server/src/main.ts'],
  { env: { WATTSKA_LOG: '0', ...process.env, PORT: String(apiPort) } },
);
// Vite allows one dev server per project unless told otherwise. The e2e tests run several, each on its own
// ports, and the check above already stops two on the same one.
start('web app (Vite)', 'npx', ['vite', '--strictPort', '--clearScreen', 'false', '--bypass-lock'], {
  cwd: 'apps/client',
  env: { ...process.env, CLIENT_PORT: String(webPort), API_PORT: String(apiPort) },
});

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
