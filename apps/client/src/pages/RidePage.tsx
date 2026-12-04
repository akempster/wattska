import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { fmtDuration, fmtKm, type RideMode, type Route } from '@neutron/core';
import { downloadBytes } from '../api.ts';
import {
  adjustErg,
  connectSimulator,
  devices,
  deviceStates,
  discardRecovered,
  feel,
  finished,
  finishRide,
  lap,
  loadRoute,
  prepareRide,
  profile,
  profileIsDefault,
  recovery,
  ride,
  routes,
  saveFeel,
  saveRecovered,
  setMode,
  snap,
  startRide,
  togglePause,
  trainer,
} from '../store.ts';
import { Hud } from '../views/Hud.tsx';
import { ProfileView } from '../views/ProfileView.tsx';

function Setup({ go }: { go: (page: string) => void }) {
  const routeId = useSignal(localStorage.getItem('neutron.lastRoute') ?? 'rolling');
  const mode = useSignal<RideMode>('sim');
  const erg = useSignal(150);
  const err = useSignal<string | null>(null);
  const t = trainer.value;
  return (
    <div class="page">
      {recovery.value && (
        <div class="warn">
          An unfinished ride from {new Date(recovery.value.startedAt).toLocaleString('en-GB')} was found (
          {fmtDuration(recovery.value.samples.length * 1000)}).
          <div class="btns">
            <button class="primary" onClick={saveRecovered}>
              Save it
            </button>
            <button onClick={discardRecovered}>Discard</button>
          </div>
        </div>
      )}
      {profileIsDefault.value && (
        <div class="warn">
          Rider profile not set; speeds use a placeholder rider. <a onClick={() => go('settings')}>Set weight and height</a>.
        </div>
      )}
      <section class="card">
        <h3>Ride</h3>
        <div class="device-summary">
          Trainer: {t ? `${t.name} (${deviceStates.value.trainer})` : 'none'} · HR: {devices.value.hr?.name ?? 'none'} · Cadence:{' '}
          {devices.value.cadence?.name ?? 'none'}
          {!t && (
            <div class="btns">
              <button onClick={() => go('devices')}>Pair devices</button>
              <button onClick={() => connectSimulator()}>Use simulator</button>
            </div>
          )}
        </div>
        <label>
          Route
          <select value={routeId.value} onChange={(e) => (routeId.value = (e.target as HTMLSelectElement).value)}>
            {routes.value.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} {r.source !== 'synthetic' ? `· ${fmtKm(r.lengthM, 1)} km · ${r.ascentM} m` : ''}
              </option>
            ))}
          </select>
        </label>
        <div class="seg">
          {(['sim', 'erg'] as RideMode[]).map((m) => (
            <button key={m} class={mode.value === m ? 'on' : ''} onClick={() => (mode.value = m)}>
              {m === 'sim' ? 'Route (gradient)' : 'ERG (fixed watts)'}
            </button>
          ))}
        </div>
        {mode.value === 'erg' && (
          <label>
            ERG target (W)
            <input type="number" min={50} max={1500} step={5} value={erg.value} onInput={(e) => (erg.value = +(e.target as HTMLInputElement).value)} />
          </label>
        )}
        {mode.value === 'sim' && (
          <label class="slider">
            Trainer difficulty <b>{feel.value.difficultyPct}%</b>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={feel.value.difficultyPct}
              onInput={(e) => saveFeel({ ...feel.value, difficultyPct: +(e.target as HTMLInputElement).value })}
            />
          </label>
        )}
        {err.value && <div class="warn">{err.value}</div>}
        <div class="btns">
          <button
            class="primary big"
            onClick={async () => {
              err.value = null;
              try {
                localStorage.setItem('neutron.lastRoute', routeId.value);
                await prepareRide(routeId.value, mode.value, erg.value);
              } catch (e) {
                err.value = `Could not load route: ${(e as Error).message}`;
              }
            }}
          >
            Go to start line
          </button>
        </div>
      </section>
      <Finished />
    </div>
  );
}

function Finished() {
  const f = finished.value;
  if (!f) return null;
  const s = f.record.stats;
  const name = `neutron-${new Date(f.record.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.fit`;
  return (
    <section class="card">
      <h3>Last ride · {f.record.routeName}</h3>
      <div class="summary-grid">
        <div>
          <b>{fmtDuration(s.movingS * 1000)}</b>moving
        </div>
        <div>
          <b>{fmtKm(s.distanceM)}</b>km
        </div>
        <div>
          <b>{s.avgPowerW ?? '–'}</b>avg W
        </div>
        <div>
          <b>{s.normalizedPowerW ?? '–'}</b>NP
        </div>
        <div>
          <b>{s.avgHeartRate ?? '–'}</b>avg bpm
        </div>
        <div>
          <b>{s.ascentM}</b>m up
        </div>
        <div>
          <b>{s.workKj}</b>kJ
        </div>
      </div>
      <p class="hint">
        Server:{' '}
        {f.upload === 'ok' ? 'saved ✓' : f.upload === 'pending' ? 'uploading…' : `not saved yet (${f.error}); will retry on next start`}
      </p>
      <div class="btns">
        <button class="primary" onClick={() => downloadBytes(f.fit, name, 'application/vnd.ant.fit')}>
          Download FIT
        </button>
        <button onClick={() => (finished.value = null)}>Dismiss</button>
      </div>
    </section>
  );
}

function Riding() {
  const s = snap.value;
  const eng = ride.value!;
  const route = useSignal<Route | null>(null);
  const confirmEnd = useSignal(false);

  useEffect(() => {
    void loadRoute(eng.route.id).then((r) => (route.value = r));
  }, [eng]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === ' ') {
        e.preventDefault();
        if (eng.state === 'ready') startRide();
        else togglePause();
      } else if (e.key === 'l' || e.key === 'L') lap();
      else if (e.key === 'ArrowUp') adjustErg(e.shiftKey ? 25 : 5);
      else if (e.key === 'ArrowDown') adjustErg(e.shiftKey ? -25 : -5);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [eng]);

  return (
    <div class="ride">
      {route.value && <ProfileView route={route.value} />}
      {s && <Hud s={s} ftp={profile.value.ftpW} />}
      <div class="ride-controls">
        {s?.state === 'ready' && (
          <button class="primary big" onClick={startRide}>
            Start
          </button>
        )}
        {(s?.state === 'riding' || s?.state === 'paused') && (
          <>
            <button onClick={togglePause}>{s.state === 'paused' ? 'Resume' : 'Pause'}</button>
            <button onClick={lap}>Lap</button>
            <div class="seg small">
              <button class={s.mode === 'sim' ? 'on' : ''} onClick={() => setMode('sim')}>
                Route
              </button>
              <button class={s.mode === 'erg' ? 'on' : ''} onClick={() => setMode('erg')}>
                ERG
              </button>
            </div>
            {s.mode === 'erg' && (
              <>
                <button onClick={() => adjustErg(-10)}>−10 W</button>
                <span class="erg-target">{s.ergWatts} W</span>
                <button onClick={() => adjustErg(10)}>+10 W</button>
              </>
            )}
            {!confirmEnd.value ? (
              <button class="danger" onClick={() => (confirmEnd.value = true)}>
                End
              </button>
            ) : (
              <>
                <button class="danger" onClick={() => finishRide()}>
                  Save &amp; end
                </button>
                <button onClick={() => (confirmEnd.value = false)}>Keep riding</button>
              </>
            )}
          </>
        )}
        {s?.state === 'ready' && (
          <button
            onClick={() => {
              ride.value = null;
              snap.value = null;
            }}
          >
            Back
          </button>
        )}
      </div>
      {!trainer.value && <div class="toast">No trainer connected: power will read 0.</div>}
    </div>
  );
}

export function RidePage({ go }: { go: (page: string) => void }) {
  return ride.value ? <Riding /> : <Setup go={go} />;
}
