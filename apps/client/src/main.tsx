import { signal } from '@preact/signals';
import { render } from 'preact';
import { DevicesPage } from './pages/DevicesPage.tsx';
import { RidePage } from './pages/RidePage.tsx';
import { RidesPage } from './pages/RidesPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { deviceStates, init, serverOnline, snap } from './store.ts';
import './styles.css';

type Page = 'ride' | 'devices' | 'rides' | 'settings';
const PAGES: Page[] = ['ride', 'devices', 'rides', 'settings'];
const fromHash = (): Page => {
  const h = location.hash.slice(1) as Page;
  return PAGES.includes(h) ? h : 'ride';
};
const page = signal<Page>(fromHash());
window.addEventListener('hashchange', () => (page.value = fromHash()));
const go = (p: string) => (location.hash = p);

function Nav() {
  const st = snap.value?.state;
  const riding = st === 'riding' || st === 'paused';
  if (riding && page.value === 'ride') return null; // full screen while riding
  const t = deviceStates.value.trainer;
  return (
    <nav>
      <span class="brand">Neutron</span>
      {PAGES.map((p) => (
        <a key={p} href={`#${p}`} class={page.value === p ? 'on' : ''}>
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
  return (
    <>
      <Nav />
      {page.value === 'ride' && <RidePage go={go} />}
      {page.value === 'devices' && <DevicesPage />}
      {page.value === 'rides' && <RidesPage />}
      {page.value === 'settings' && <SettingsPage />}
    </>
  );
}

render(<App />, document.getElementById('app')!);
void init();
