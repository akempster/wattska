import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { fmtDuration, fmtKm, MIN_COUNTED_S, ownRoutesOpen, type TestRideSummary } from '@neutron/core';
import { api, type Bests, type CurveBest, type RideIndexEntry, riderUrl } from '../api.ts';
import { exploration, refreshRoutes, refreshWorkouts, routes, workouts } from '../store.ts';
import { PowerCurveChart } from '../views/Charts.tsx';
import { markersText } from '../views/TestRide.tsx';

const curvePoints = (c: CurveBest) => Object.fromEntries(Object.entries(c).map(([d, v]) => [d, v.watts]));
const KEY_DURATIONS: [number, string][] = [
  [5, '5 s'],
  [60, '1 min'],
  [300, '5 min'],
  [1200, '20 min'],
  [3600, '60 min'],
];

function BestsCard() {
  const bests = useSignal<Bests | null>(null);
  const recent = useSignal<CurveBest | null>(null);
  useEffect(() => {
    void api.bests().then((b) => (bests.value = b)).catch(() => {});
    void api.curve(90).then((c) => (recent.value = c.curve)).catch(() => {});
  }, []);
  const b = bests.value;
  if (!b || b.rides === 0) return null;
  const date = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
  return (
    <section class="card">
      <h3>Personal bests</h3>
      <div class="bests-grid">
        {KEY_DURATIONS.map(([d, lab]) =>
          b.curve[d] ? (
            <a key={d} href={`#rides/${encodeURIComponent(b.curve[d].rideId)}`} style={{ textDecoration: 'none' }}>
              <div>
                <b>{b.curve[d].watts} W</b>
                {lab} · {date(b.curve[d].date)}
              </div>
            </a>
          ) : null,
        )}
        {b.distance && (
          <div>
            <b>{fmtKm(b.distance.value, 1)} km</b>longest ride
          </div>
        )}
        {b.duration && (
          <div>
            <b>{fmtDuration(b.duration.value * 1000)}</b>longest time
          </div>
        )}
        {b.climb && (
          <div>
            <b>{b.climb.value} m</b>most climbing
          </div>
        )}
        {b.work && (
          <div>
            <b>{b.work.value} kJ</b>most work
          </div>
        )}
      </div>
      <PowerCurveChart
        lines={[
          { label: 'All time', color: '#f0b429', points: curvePoints(b.curve) },
          ...(recent.value ? [{ label: 'Last 90 days', color: '#4dabf7', points: curvePoints(recent.value) }] : []),
        ]}
      />
    </section>
  );
}

/** Simulator and replay rides, kept apart from real ones; folded away unless there are any. */
function TestRidesCard() {
  const list = useSignal<TestRideSummary[] | null>(null);
  const copied = useSignal<string | null>(null);
  const load = () =>
    api
      .listTestRides()
      .then((r) => (list.value = r.rides))
      .catch(() => {});
  useEffect(() => {
    void load();
  }, []);
  const rides = list.value;
  if (!rides?.length) return null;
  return (
    <section class="card">
      <details>
        <summary>
          <b>Test rides</b> <span class="hint">({rides.length}, on the simulator or a replay; not in your rides or stats)</span>
        </summary>
        <ul class="plain">
          {rides.map((r) => (
            <li key={r.id}>
              {new Date(r.startedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · {r.routeName} ·{' '}
              {fmtKm(r.distanceM, 1)} km · {fmtDuration(r.movingS * 1000)} · {r.markers.length} marker{r.markers.length === 1 ? '' : 's'}
              {r.app && <span class="hint"> · {r.app}</span>}{' '}
              {r.markers.length > 0 && (
                <button
                  class="small"
                  onClick={async () => {
                    const full = await api.getTestRide(r.id);
                    await navigator.clipboard.writeText(markersText(full, r.app ?? '?'));
                    copied.value = r.id;
                  }}
                >
                  {copied.value === r.id ? 'Copied' : 'Copy markers'}
                </button>
              )}{' '}
              <button
                class="danger small"
                onClick={async () => {
                  if (!confirm('Delete this test ride? It moves to the server trash folder.')) return;
                  await api.deleteTestRide(r.id);
                  await load();
                }}
              >
                Delete
              </button>
              {r.markers.some((m) => m.note) && (
                <ol class="hint">
                  {r.markers.map((m) => (
                    <li key={m.n} value={m.n}>
                      {fmtKm(m.distanceM, 2)} km{m.note ? `: ${m.note}` : ''}
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function RidesPage() {
  const rides = useSignal<RideIndexEntry[] | null>(null);
  const err = useSignal<string | null>(null);
  const msg = useSignal<string | null>(null);
  const wmsg = useSignal<string | null>(null);
  const load = async () => {
    try {
      rides.value = (await api.listRides()).rides;
      err.value = null;
    } catch (e) {
      err.value = (e as Error).message;
    }
  };
  useEffect(() => {
    void load();
  }, []);

  return (
    <div class="page">
      <BestsCard />
      <section class="card">
        <h3>Rides</h3>
        {err.value && <div class="warn">Server unavailable: {err.value}</div>}
        {rides.value?.length === 0 && <p class="hint">No rides yet.</p>}
        <table class="rides">
          <tbody>
            {rides.value?.map((r) => (
              <tr key={r.id} class="clickable" onClick={() => (location.hash = `rides/${encodeURIComponent(r.id)}`)}>
                <td>
                  {r.summary.startTime
                    ? new Date(r.summary.startTime).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
                    : r.id}
                  {r.name && <div class="hint">{r.name}</div>}
                  {r.joined && <div class="hint">Joined from {r.joined.length} rides</div>}
                  {(r.summary.totalTimerS ?? 0) < MIN_COUNTED_S && <div class="hint">False start: not counted in bests or career</div>}
                </td>
                <td>{fmtDuration((r.summary.totalTimerS ?? 0) * 1000)}</td>
                <td>{fmtKm(r.summary.totalDistanceM ?? 0, 1)} km</td>
                <td>{r.summary.avgPowerW ?? '–'} W</td>
                <td>{r.summary.normalizedPowerW ?? '–'} NP</td>
                <td>{r.summary.avgHeartRate ?? '–'} bpm</td>
                <td class="btns" onClick={(e) => e.stopPropagation()}>
                  <a class="button" href={riderUrl(`/api/rides/${encodeURIComponent(r.id)}/fit`)} download>
                    FIT
                  </a>
                  <button
                    class="danger"
                    onClick={async () => {
                      if (!confirm('Delete this ride? It moves to the server trash folder.')) return;
                      await api.deleteRide(r.id);
                      await load();
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <TestRidesCard />
      <section class="card">
        <h3>Routes</h3>
        <p class="hint">Import a GPX file. Elevation comes from the file, smoothed; DEM correction arrives in a later milestone.
          {exploration.value && !ownRoutesOpen(exploration.value) && ' Your own routes can be ridden once the second region opens, or with everything unlocked in Settings.'}</p>
        <input
          type="file"
          accept=".gpx,application/gpx+xml"
          onChange={async (e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (!f) return;
            try {
              const r = await api.importGpx(await f.text(), f.name.replace(/\.gpx$/i, ''));
              msg.value = `Imported ${r.route.name}: ${fmtKm(r.route.lengthM, 1)} km, ${r.route.ascentM} m climbing`;
              await refreshRoutes();
            } catch (er) {
              msg.value = `Import failed: ${(er as Error).message}`;
            }
          }}
        />
        {msg.value && <p class="hint">{msg.value}</p>}
        <ul class="plain">
          {routes.value
            .filter((r) => r.source !== 'synthetic')
            .map((r) => (
              <li key={r.id}>
                {r.name} · {fmtKm(r.lengthM, 1)} km · {r.ascentM} m · max {(r.maxGrade * 100).toFixed(0)}%{' '}
                <button
                  class="danger small"
                  onClick={async () => {
                    if (!confirm(`Delete route ${r.name}?`)) return;
                    await api.deleteRoute(r.id);
                    await refreshRoutes();
                  }}
                >
                  Delete
                </button>
              </li>
            ))}
        </ul>
      </section>
      <section class="card">
        <h3>Workouts</h3>
        <p class="hint">Built-in sessions plus any imported Zwift .zwo files. Import from the Ride tab or here.</p>
        <input
          type="file"
          accept=".zwo,.xml"
          onChange={async (e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (!f) return;
            try {
              const r = await api.importZwo(await f.text());
              wmsg.value = `Imported ${r.workout.name}`;
              await refreshWorkouts();
            } catch (er) {
              wmsg.value = `Import failed: ${(er as Error).message}`;
            }
          }}
        />
        {wmsg.value && <p class="hint">{wmsg.value}</p>}
        <ul class="plain">
          {workouts.value.map((w) => (
            <li key={w.id}>
              {w.name} · {fmtDuration(w.durationS * 1000)}{' '}
              {w.source !== 'builtin' && (
                <button
                  class="danger small"
                  onClick={async () => {
                    if (!confirm(`Delete workout ${w.name}?`)) return;
                    await api.deleteWorkout(w.id);
                    await refreshWorkouts();
                  }}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
