// Runs the API server (with file watching) and the Vite dev server together.
// PORT (if set, e.g. by a preview tool) is the port the browser uses, i.e. Vite.
// API_PORT is the internal API port that Vite proxies /api to.
import { spawn } from 'node:child_process';

const webPort = process.env.PORT ?? '5173';
const apiPort = process.env.API_PORT ?? '8787';

const procs = [
  spawn(process.execPath, ['--watch-path=apps/server/src', '--watch-path=packages', 'apps/server/src/main.ts'], {
    stdio: 'inherit',
    env: { NEUTRON_LOG: '0', ...process.env, PORT: apiPort },
  }),
  spawn('npx', ['vite', '--strictPort'], {
    cwd: 'apps/client',
    stdio: 'inherit',
    env: { ...process.env, CLIENT_PORT: webPort, API_PORT: apiPort },
  }),
];
const stop = () => {
  for (const p of procs) p.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => code && code !== 0 && console.error(`child exited with ${code}`));
