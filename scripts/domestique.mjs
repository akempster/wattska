// Runs the domestique: this computer draws the 3D view and sends it to screens on the home
// network. It's the app's #domestique page in a Chrome of its own, without a window.
//
//   npm run domestique -- https://neutron.home.example.org
//
// --quality=high (or medium, low) suits a computer that can't manage the best.
// NEUTRON_URL works in place of the argument, CHROME picks the browser, and --window shows it
// (needed once to sign in, where the server has logins and it draws for a rider who isn't the owner).
import { spawn, spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const shown = args.includes('--window');
const given = args.find((a) => !a.startsWith('--')) ?? process.env.NEUTRON_URL;
let url;
try {
  url = new URL(given);
  const level = args.find((a) => a.startsWith('--quality='))?.slice(10);
  url.hash = level ? `domestique/${level}` : 'domestique';
} catch {
  console.error('Which server? For example: npm run domestique -- https://neutron.home.example.org');
  process.exit(1);
}

const chrome = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].find((c) => c && spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
if (!chrome) {
  console.error('No Chrome or Chromium found. Set CHROME to its command.');
  process.exit(1);
}

const flags = [
  ...(shown ? [] : ['--headless=new', '--window-size=1280,720']),
  `--user-data-dir=${join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'neutron-domestique')}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  // The graphics card draws, and makes the video. Chrome leaves the second off on Linux unless asked.
  '--enable-gpu',
  '--ignore-gpu-blocklist',
  '--use-gl=angle',
  '--use-angle=gl',
  '--enable-features=AcceleratedVideoEncoder,VaapiIgnoreDriverChecks',
  // Give screens this computer's real address: phones can't always look up the made-up one Chrome gives instead.
  '--disable-features=WebRtcHideLocalIpsWithMdns',
  // Keep drawing at full speed with no window, or one that's covered.
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--remote-debugging-pipe',
];

let child = null;
let stopping = false;
let wait = 2000;
const say = (m) => console.log(`${new Date().toLocaleTimeString()}  ${m}`);

function start() {
  const at = Date.now();
  // The pipe is Chrome's own control line, open to nothing else. Used to hear what the page says it's doing.
  child = spawn(chrome, [...flags, url.href], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , tell, hear] = child.stdio;
  let id = 0;
  const ask = (method, params = {}, sessionId) => tell.write(`${JSON.stringify({ id: ++id, method, params, sessionId })}\0`);
  tell.on('error', () => {});
  ask('Target.setDiscoverTargets', { discover: true });
  let buf = '';
  let last = '';
  hear.setEncoding('utf8').on('data', (d) => {
    buf += d;
    const msgs = buf.split('\0');
    buf = msgs.pop();
    for (const m of msgs) {
      const { method, params } = JSON.parse(m);
      if (method === 'Target.targetCreated' && params.targetInfo.type === 'page') ask('Target.attachToTarget', { targetId: params.targetInfo.targetId, flatten: true });
      else if (method === 'Target.attachedToTarget') ask('Runtime.enable', {}, params.sessionId);
      else if (method === 'Runtime.consoleAPICalled' && params.args[0]?.value === 'domestique:') {
        const says = String(params.args[1]?.value);
        // The figures change every couple of seconds: once per size and number of screens is enough.
        const gist = says.replace(/ at \d+ fps, [\d.]+ Mbit\/s/, '');
        if (gist !== last) say(says);
        last = gist;
      }
    }
  });
  child.on('exit', (code) => {
    if (stopping) process.exit(0);
    if (shown && code === 0) process.exit(0); // the window was closed
    wait = Date.now() - at > 60_000 ? 2000 : Math.min(60_000, wait * 2);
    say(`Chrome stopped (${code}). Starting it again in ${wait / 1000} s.`);
    setTimeout(start, wait);
  });
}

for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    stopping = true;
    child?.kill('SIGTERM');
    setTimeout(() => process.exit(0), 3000).unref();
  });

say(`Drawing for ${url.origin}`);
start();
