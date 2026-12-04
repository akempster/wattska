import { signal } from '@preact/signals';
import { render } from 'preact';
import { DevicesPage } from './pages/DevicesPage.tsx';
import { RideDetailPage } from './pages/RideDetailPage.tsx';
import { RidePage } from './pages/RidePage.tsx';
import { RidesPage } from './pages/RidesPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { deviceStates, init, serverOnline, snap } from './store.ts';
import './styles.css';

type Page = 'ride' | 'devices' | 'rides' | 'settings';
const PAGES: Page[] = ['ride', 'devices', 'rides', 'settings'];

interface RouteState {
  page: Page;
  /** Sub-path, e.g. a ride id for "rides/<id>". */
  sub: string | null;
}

const fromHash = (): RouteState => {
  const [head, ...rest] = location.hash.slice(1).split('/');
  const page = (PAGES.includes(head as Page) ? head : 'ride') as Page;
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
  const riding = st === 'riding' || st === 'paused';
  if (riding && route.value.page === 'ride') return null; // full screen while riding
  const t = deviceStates.value.trainer;
  return (
    <nav>
      <span class="brand">Neutron</span>
      {PAGES.map((p) => (
        <a key={p} href={`#${p}`} class={route.value.page === p ? 'on' : ''}>
          {p[0]!.toUpperCase() + p.slice(1)}
        </a>
      ))}
      <span class="status">
        <span class={`dot ${t}`} title={`trainer ${t}`} />
        {serverOnline.value === false && <span class="pill error">server offline</span>}
      </span>
    </nav>
  );
}

function App() {
  const { page, sub } = route.value;
  return (
    <>
      <Nav />
      {page === 'ride' && <RidePage go={go} />}
      {page === 'devices' && <DevicesPage />}
      {page === 'rides' && (sub ? <RideDetailPage id={sub} /> : <RidesPage />)}
      {page === 'settings' && <SettingsPage />}
    </>
  );
}

render(<App />, document.getElementById('app')!);
void init();
