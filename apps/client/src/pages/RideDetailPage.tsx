import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { fmtDuration, fmtKm, guessFtp, hrDrift, normalizedPower, powerCurve, type FitDetail, type JoinOffer } from '@neutron/core';
import { api, type CurveBest, type RideIndexEntry, riderUrl } from '../api.ts';
import { profile, splitRide } from '../store.ts';
import { JoinRides } from '../views/JoinRides.tsx';
import { HrZones } from '../views/HrZones.tsx';
import { PowerCurveChart, powerZone, TimeSeries, ZONE_COLOURS, type Panel } from '../views/Charts.tsx';

const ZONE_NAMES = ['Recovery', 'Endurance', 'Tempo', 'Threshold', 'VO₂ max', 'Anaerobic', 'Neuromuscular'];

/** Heart-rate drift (aerobic decoupling): power per beat, first half against second. */
function Drift({ power, hr }: { power: (number | null)[]; hr: (number | null)[] }) {
  const d = hrDrift(power.map((p, i) => ({ powerW: p, heartRateBpm: hr[i] ?? null })));
  if (!d) return null;
  const verdict = d.pct < 5 ? 'held steady' : d.pct < 10 ? 'drifted a little' : 'drifted a lot';
  return (
    <p class="drift">
      <strong>Heart-rate drift {d.pct > 0 ? '+' : ''}{d.pct.toFixed(1)}%</strong> ({verdict}): first half {d.first.powerW} W at{' '}
      {d.first.hrBpm} bpm, second half {d.second.powerW} W at {d.second.hrBpm} bpm.{' '}
      <span class="hint">Means most on a steady ride; under 5% says your aerobic base held up.</span>
    </p>
  );
}

function Zones({ power, ftp }: { power: (number | null)[]; ftp: number }) {
  const secs = Array(7).fill(0) as number[];
  for (const p of power) if (p != null && p > 0) secs[powerZone(p / ftp)]!++;
  const total = secs.reduce((a, b) => a + b, 0) || 1;
  return (
    <div class="zones">
      {secs.map((s, i) => (
        <div class="zone-row" key={i}>
          <span>
            Z{i + 1} {ZONE_NAMES[i]}
          </span>
          <div>
            <div class="zone-bar" style={{ width: `${(100 * s) / total}%`, background: ZONE_COLOURS[i] }} />
          </div>
          <span class="hint">{fmtDuration(s * 1000)}</span>
        </div>
      ))}
    </div>
  );
}

export function RideDetailPage({ id }: { id: string }) {
  const data = useSignal<{ ride: RideIndexEntry; detail: FitDetail; allTime: CurveBest; joins: JoinOffer | null } | null>(null);
  const err = useSignal<string | null>(null);
  const smooth = useSignal(5);
  useEffect(() => {
    void api
      .rideDetail(id)
      .then((d) => (data.value = d))
      .catch((e) => (err.value = (e as Error).message));
  }, [id]);

  if (err.value)
    return (
      <div class="page">
        <div class="warn">Could not load ride: {err.value}</div>
      </div>
    );
  const d = data.value;
  if (!d) return <div class="page">Loading…</div>;
  const { ride, detail } = d;
  const s = ride.summary;
  const ftp = profile.value.ftpW ?? guessFtp(profile.value.riderMassKg);
  const powers = detail.power.map((p) => p ?? 0);
  const curve = ride.curve ?? powerCurve(powers, undefined, detail.t);
  const np = s.normalizedPowerW ?? normalizedPower(powers, detail.t);
  const intensity = np ? np / ftp : null;
  const tss = np && s.totalTimerS ? Math.round(((s.totalTimerS * np * (np / ftp)) / (ftp * 3600)) * 100) : null;
  const hasPower = detail.power.some((p) => p != null);
  const panels: Panel[] = [
    ...(hasPower ? [{ label: 'Power', unit: 'W', color: '#f0b429', values: detail.power, fill: true, zero: true }] : []),
    ...(detail.heartRate.some((v) => v != null) ? [{ label: 'Heart rate', unit: 'bpm', color: '#ff6b6b', values: detail.heartRate }] : []),
    ...(detail.cadence.some((v) => v != null) ? [{ label: 'Cadence', unit: 'rpm', color: '#4dabf7', values: detail.cadence }] : []),
    {
      label: 'Speed',
      unit: 'km/h',
      color: '#51cf66',
      values: detail.speedMs.map((v) => (v == null ? null : v * 3.6)),
      digits: 1,
    },
    { label: 'Elevation', unit: 'm', color: '#adb5bd', values: detail.altitudeM, fill: true },
  ];
  const curveLines = [
    { label: 'This ride', color: '#f0b429', points: curve },
    {
      label: 'All-time best',
      color: '#4dabf766',
      points: Object.fromEntries(Object.entries(d.allTime).map(([k, v]) => [k, v.watts])),
    },
  ];

  return (
    <div class="page">
      <div class="btns">
        <a class="button" href="#rides">
          ← Rides
        </a>
        <a class="button" href={riderUrl(`/api/rides/${encodeURIComponent(ride.id)}/fit`)} download>
          Download FIT
        </a>
        {ride.joined && (
          <button
            onClick={async () => {
              if (!confirm('Split this back into the two rides it was joined from?')) return;
              try {
                await splitRide(ride.id);
                location.hash = 'rides';
              } catch (e) {
                err.value = (e as Error).message;
              }
            }}
          >
            Split into {ride.joined.length} rides
          </button>
        )}
      </div>
      <section class="card">
        <h3>
          {ride.name ?? 'Ride'} ·{' '}
          {s.startTime ? new Date(s.startTime).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' }) : ''}
        </h3>
        {d.joins && <JoinRides key={ride.id} id={ride.id} offer={d.joins} onJoined={(id) => (location.hash = `rides/${encodeURIComponent(id)}`)} />}
        <div class="summary-grid">
          <div>
            <b>{fmtDuration((s.totalTimerS ?? 0) * 1000)}</b>moving
          </div>
          <div>
            <b>{fmtKm(s.totalDistanceM ?? 0)}</b>km
          </div>
          <div>
            <b>{s.avgPowerW ?? '–'}</b>avg W
          </div>
          <div>
            <b>{np ?? '–'}</b>NP
          </div>
          <div>
            <b>{s.maxPowerW ?? '–'}</b>max W
          </div>
          <div>
            <b>{s.avgHeartRate ?? '–'}</b>avg bpm
          </div>
          <div>
            <b>{s.maxHeartRate ?? '–'}</b>max bpm
          </div>
          <div>
            <b>{s.avgCadence ?? '–'}</b>avg rpm
          </div>
          <div>
            <b>{s.totalAscentM ?? 0}</b>m up
          </div>
          {intensity && (
            <div>
              <b>{intensity.toFixed(2)}</b>IF
            </div>
          )}
          {tss != null && (
            <div>
              <b>{tss}</b>TSS
            </div>
          )}
        </div>
        <p class="hint">
          IF/TSS and zones use FTP {ftp} W{profile.value.ftpW ? '' : ' (estimated)'}.
          {(s.software || ride.clientVersion) && <> Recorded with {s.software ?? `Neutron ${ride.clientVersion}`}.</>}
        </p>
      </section>
      <section class="card">
        <div class="btns">
          <h3 style={{ marginRight: 'auto' }}>Charts</h3>
          <label class="slider" style={{ minWidth: '180px' }}>
            Smoothing <b>{smooth.value} s</b>
            <input type="range" min={1} max={30} value={smooth.value} onInput={(e) => (smooth.value = +(e.target as HTMLInputElement).value)} />
          </label>
        </div>
        <TimeSeries t={detail.t} panels={panels} smooth={smooth.value} />
      </section>
      {hasPower && (
        <section class="card">
          <h3>Power curve</h3>
          <PowerCurveChart lines={curveLines} />
        </section>
      )}
      {hasPower && (
        <section class="card">
          <h3>Time in power zones</h3>
          <Zones power={detail.power} ftp={ftp} />
        </section>
      )}
      {detail.heartRate.some((v) => v != null) && (
        <section class="card">
          <h3>Time in heart-rate zones</h3>
          {profile.value.maxHrBpm ? (
            <HrZones hr={detail.heartRate} maxHrBpm={profile.value.maxHrBpm} />
          ) : (
            <p class="hint">Set your max heart rate in Settings → Rider to see heart-rate zones.</p>
          )}
          <Drift power={detail.power} hr={detail.heartRate} />
        </section>
      )}
      {detail.laps.length > 1 && (
        <section class="card">
          <h3>Laps</h3>
          <table class="laps">
            <thead>
              <tr>
                <th>#</th>
                <th>Time</th>
                <th>Distance</th>
                <th>Avg W</th>
                <th>NP</th>
                <th>Max W</th>
                <th>Avg bpm</th>
                <th>Avg rpm</th>
              </tr>
            </thead>
            <tbody>
              {detail.laps.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{fmtDuration(l.durationS * 1000)}</td>
                  <td>{l.distanceM != null ? `${fmtKm(l.distanceM)} km` : '–'}</td>
                  <td>{l.avgPowerW ?? '–'}</td>
                  <td>{l.normalizedPowerW ?? '–'}</td>
                  <td>{l.maxPowerW ?? '–'}</td>
                  <td>{l.avgHeartRate ?? '–'}</td>
                  <td>{l.avgCadence ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
