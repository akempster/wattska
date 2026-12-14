import { useSignal } from '@preact/signals';
import { fmtDuration, fmtKm, type RideMarker, type RideRecord, type RideSnapshot } from '@neutron/core';
import { dropMarker, onSimulator, saveMarkerNotes, seekRide, setWarp, warp, WARPS } from '../store.ts';

/** Jump buttons, in metres. */
const JUMPS = [-1000, 1000, 5000];

/**
 * Test-ride controls under the ride buttons: fast-forward and jumping along the
 * road (simulator only), and markers to point at bugs later.
 */
export function TestBar({ s }: { s: RideSnapshot }) {
  // The slider shows where it's being dragged, and only jumps on release.
  const dragging = useSignal<number | null>(null);
  const sim = onSimulator.value;
  if (!s.test && !sim) return null;
  const started = s.state === 'riding' || s.state === 'paused';
  const lengthM = s.routeLengthM;
  const at = dragging.value ?? s.distanceM;
  return (
    <div class="test-bar">
      {sim && (
        <div class="seg small" title="Fast-forward the simulator">
          {WARPS.map((x) => (
            <button key={x} class={warp.value === x ? 'on' : ''} onClick={() => setWarp(x)}>
              {x}×
            </button>
          ))}
        </div>
      )}
      {sim && started && (
        <>
          {JUMPS.map((m) => (
            <button key={m} class="small" onClick={() => seekRide(s.distanceM + m)}>
              {m > 0 ? '+' : '−'}
              {Math.abs(m) / 1000} km
            </button>
          ))}
          <input
            type="range"
            class="test-seek"
            aria-label="Jump along the road"
            min={0}
            max={Math.round(lengthM)}
            step={10}
            value={Math.round(Math.min(at, lengthM))}
            onInput={(e) => (dragging.value = Number((e.target as HTMLInputElement).value))}
            onChange={(e) => {
              seekRide(Number((e.target as HTMLInputElement).value));
              dragging.value = null;
            }}
          />
          <span class="test-at">
            {fmtKm(at, 2)} / {fmtKm(lengthM, 1)} km
          </span>
        </>
      )}
      {started && (
        <button class="small test-mark" onClick={dropMarker} title="Drop a marker here (M)">
          Mark{s.markers ? ` (${s.markers})` : ''}
        </button>
      )}
      <span class="pill test-pill" title="Simulator and replay rides are kept apart: not in your rides, stats, bests or career">
        Test ride
      </span>
    </div>
  );
}

function markerLine(m: RideMarker): string {
  const where = m.lat != null && m.lon != null ? ` · ${m.lat.toFixed(5)},${m.lon.toFixed(5)}` : '';
  const power = m.powerW != null ? ` · ${m.powerW} W` : '';
  return `#${m.n} ${fmtKm(m.distanceM, 2)} km on ${m.road} · ${fmtDuration(m.movingS * 1000)} in · ${(Math.round(m.grade * 1000) / 10 || 0).toFixed(1)} % · ${(m.speedMs * 3.6).toFixed(1)} km/h${power}${m.view ? ` · ${m.view}` : ''}${where}`;
}

/** Markers as plain text, for pasting into a bug report. */
export function markersText(r: RideRecord, app: string): string {
  const head = `Test ride ${r.id} (${r.test}) · ${r.routeName} · ${new Date(r.startedAt).toISOString()} · app ${app}`;
  return [head, ...(r.markers ?? []).map((m) => `${markerLine(m)}${m.note ? `\n   ${m.note}` : ''}`)].join('\n');
}

/** On the finish screen of a test ride: its markers, with a note for each. */
export function TestRideMarkers({ r, app }: { r: RideRecord; app: string }) {
  const notes = useSignal<Record<number, string>>(Object.fromEntries((r.markers ?? []).map((m) => [m.n, m.note ?? ''])));
  const copied = useSignal(false);
  const markers = r.markers ?? [];
  const dirty = markers.some((m) => (notes.value[m.n] ?? '').trim() !== (m.note ?? ''));
  return (
    <div class="pbs test-markers">
      <b>
        Test ride{r.test === 'replay' ? ' (replay)' : ''}: kept apart from your rides, not counted in stats, bests or career.
      </b>
      {markers.length === 0 ? (
        <p class="hint">No markers. Press Mark (or M) during a test ride to note a spot.</p>
      ) : (
        <>
          <ol class="plain">
            {markers.map((m) => (
              <li key={m.n}>
                <div class="hint">{markerLine(m)}</div>
                <input
                  type="text"
                  placeholder="What's wrong here?"
                  maxLength={500}
                  value={notes.value[m.n] ?? ''}
                  onInput={(e) => (notes.value = { ...notes.value, [m.n]: (e.target as HTMLInputElement).value })}
                />
              </li>
            ))}
          </ol>
          <div class="btns">
            <button class="primary" disabled={!dirty} onClick={() => void saveMarkerNotes(notes.value)}>
              Save notes
            </button>
            <button
              onClick={async () => {
                const text = markersText({ ...r, markers: markers.map((m) => ({ ...m, note: notes.value[m.n]?.trim() || undefined })) }, app);
                await navigator.clipboard.writeText(text);
                copied.value = true;
              }}
            >
              {copied.value ? 'Copied' : 'Copy as text'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
