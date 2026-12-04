import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { fmtDuration, fmtKm } from '@neutron/core';
import { api, type RideIndexEntry } from '../api.ts';
import { refreshRoutes, routes } from '../store.ts';

export function RidesPage() {
  const rides = useSignal<RideIndexEntry[] | null>(null);
  const err = useSignal<string | null>(null);
  const msg = useSignal<string | null>(null);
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
      <section class="card">
        <h3>Rides</h3>
        {err.value && <div class="warn">Server unavailable: {err.value}</div>}
        {rides.value?.length === 0 && <p class="hint">No rides yet.</p>}
        <table class="rides">
          <tbody>
            {rides.value?.map((r) => (
              <tr key={r.id}>
                <td>{r.summary.startTime ? new Date(r.summary.startTime).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : r.id}</td>
                <td>{fmtDuration((r.summary.totalTimerS ?? 0) * 1000)}</td>
                <td>{fmtKm(r.summary.totalDistanceM ?? 0, 1)} km</td>
                <td>{r.summary.avgPowerW ?? '–'} W</td>
                <td>{r.summary.normalizedPowerW ?? '–'} NP</td>
                <td>{r.summary.avgHeartRate ?? '–'} bpm</td>
                <td class="btns">
                  <a class="button" href={`/api/rides/${encodeURIComponent(r.id)}/fit`} download>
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
      <section class="card">
        <h3>Routes</h3>
        <p class="hint">
          Import a GPX file. Elevation comes from the file, smoothed; DEM correction arrives in a later milestone.
        </p>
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
    </div>
  );
}
