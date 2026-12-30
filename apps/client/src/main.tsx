import { signal } from '@preact/signals';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { CareerPage } from './pages/CareerPage.tsx';
import { DevicesPage } from './pages/DevicesPage.tsx';
import { RideDetailPage } from './pages/RideDetailPage.tsx';
import { RidePage } from './pages/RidePage.tsx';
import { RidesPage } from './pages/RidesPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { DernyPage } from './derny/DernyPage.tsx';
import { WatchPage, watchingLive } from './pages/WatchPage.tsx';
import { signInAgain, signInFirst } from './api.ts';
import { BUILD } from './build.ts';
import { rider } from './rider.ts';
import { compatibility, deviceStates, init, reloadApp, ride, serverBuild, serverOnline, snap } from './store.ts';
import { SignInPage } from './views/Account.tsx';
import './styles.css';

type Page = 'derny' | 'ride' | 'watch' | 'devices' | 'rides' | 'career' | 'settings';
const PAGES: Page[] = ['ride', 'watch', 'devices', 'rides', 'career', 'settings'];

interface RouteState {
  page: Page;
  /** Sub-path, e.g. a ride id for "rides/<id>". */
  sub: string | null;
}

const fromHash = (): RouteState => {
  const [head, ...rest] = location.hash.slice(1).split('/');
  const page = (PAGES.includes(head as Page) || head === 'derny' ? head : 'ride') as Page;
  const sub = rest.length ? decodeURIComponent(rest.join('/')) : null;
  return { page, sub };
};
const route = signal<RouteState>(fromHash());
window.addEventListener('hashchange', () => {
  route.value = fromHash();
  window.scrollTo(0, 0);
});
const go = (p: string) => (location.hash = p);

function Nav() {
  const st = snap.value?.state;
  // The ride screen is full screen from the start line until the ride ends.
  const onBike = st === 'ready' || st === 'riding' || st === 'paused';
  if (onBike && route.value.page === 'ride') return null;
  if (watchingLive.value && route.value.page === 'watch') return null;
  const t = deviceStates.value.trainer;
  return (
    <nav>
      <a class="brand" href="#settings/about" title={`Wattska ${BUILD.version}`}>
        Wattska
      </a>
      {PAGES.map((p) => (
        <a key={p} href={`#${p}`} class={route.value.page === p ? 'on' : ''}>
          {p[0]!.toUpperCase() + p.slice(1)}
        </a>
      ))}
      <span class="status">
        {rider && (
          <a href="#settings/account" title="Signed in as">
            {rider.username}
          </a>
        )}
        <span class={`dot ${t}`} title={`trainer ${t}`} />
        {serverOnline.value === false && <span class="pill error">server offline</span>}
      </span>
    </nav>
  );
}

/** On the other pages while a ride waits: where it has got to, and the way back. */
function BackToRide() {
  const s = snap.value;
  if (!s || s.state === 'finished' || route.value.page === 'ride') return null;
  return (
    <div class="back-to-ride" role="status">
      <span>{s.state === 'ready' ? 'Waiting at the start line' : `Ride paused at ${(s.distanceM / 1000).toFixed(1)} km`}</span>
      <button class="primary" onClick={() => go('ride')}>
        Back to your ride
      </button>
    </div>
  );
}

/** Shown when this app and the server are on incompatible versions. */
function VersionBanner() {
  const c = compatibility.value;
  if (!c || c.ok) return null;
  const st = snap.value?.state;
  if (st === 'ready' || st === 'riding' || st === 'paused') return null;
  return (
    <div class="version-banner" role="alert">
      <span>
        This app (<b>{BUILD.version}</b>) doesn't match the server (<b>{serverBuild.value?.version}</b>).{' '}
        {c.newer === 'server' ? 'Reload to get the matching app.' : 'The server needs updating.'}
      </span>
      {c.newer === 'server' && <button onClick={() => void reloadApp()}>Reload app</button>}
    </div>
  );
}

/** The sign-in ran out: nothing is saved to the server until they're back, and nothing goes to anyone else. */
function SignInBanner() {
  const st = snap.value?.state;
  if (!rider || !signInAgain.value || st === 'riding' || (route.value.page === 'settings' && route.value.sub === 'account')) return null;
  return (
    <div class="version-banner" role="alert">
      <span>
        <b>{rider.username}</b> is no longer signed in. Rides are kept on this device until you sign in again.
      </span>
      <button onClick={() => go('settings/account')}>Sign in</button>
    </div>
  );
}

/** The derny has nobody to draw for. It usually has no window, so the script that runs it says so too. */
function DernySignIn() {
  useEffect(() => console.info('derny:', 'Not signed in. Stop this, run it once with --window, sign in and close the window.'), []);
  return <SignInPage />;
}

function App() {
  const { page, sub } = route.value;
  // Not in the menu: a computer left to draw for the others is opened straight at it (scripts/derny.mjs).
  if (page === 'derny') return signInFirst.value || signInAgain.value ? <DernySignIn /> : <DernyPage level={sub} />;
  // Not over a ride that began while the server was away: it's kept on this device until someone signs in.
  if (signInFirst.value && !ride.value)
    return (
      <>
        <VersionBanner />
        <SignInPage />
      </>
    );
  return (
    <>
      <Nav />
      <VersionBanner />
      <SignInBanner />
      {page === 'ride' && <RidePage go={go} />}
      {page === 'watch' && <WatchPage />}
      {page === 'devices' && <DevicesPage />}
      {page === 'rides' && (sub ? <RideDetailPage id={sub} /> : <RidesPage />)}
      {page === 'career' && <CareerPage />}
      {page === 'settings' && <SettingsPage section={sub} />}
      <BackToRide />
    </>
  );
}

render(<App />, document.getElementById('app')!);
void init();
// Load the 3D view's code once the app is idle, so switching to it later never needs the server
// (after a deploy the server only has the new build's files).
const idle = (globalThis as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 3000));
idle(() => void import('./views/chase/scene.ts').catch(() => {}));
