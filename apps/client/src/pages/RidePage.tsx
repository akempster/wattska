import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { fmtDuration, fmtKm, guessFtp, type RideMode, type Route, type Workout } from '@neutron/core';
import { api, downloadBytes, type PersonalBest } from '../api.ts';
import {
  connectSimulator,
  controlAction,
  devices,
  deviceStates,
  discardRecovered,
  feel,
  finished,
  finishRide,
  loadRoute,
  loadWorkout,
  prepareRide,
  profile,
  profileIsDefault,
  recovery,
  refreshWorkouts,
  ride,
  routes,
  saveFeel,
  saveProfile,
  saveRecovered,
  setMode,
  snap,
  standUpPrompt,
  standUpScore,
  standUpSettings,
  startRide,
  togglePause,
  trainer,
  workouts,
} from '../store.ts';
import { WorkoutChart } from '../views/Charts.tsx';
import { Hud } from '../views/Hud.tsx';
import { ProfileView } from '../views/ProfileView.tsx';

const MODES: { id: RideMode; label: string }[] = [
  { id: 'sim', label: 'Route (gradient)' },
  { id: 'erg', label: 'ERG (fixed watts)' },
  { id: 'workout', label: 'Workout' },
];

function WorkoutPicker({
  workoutId,
  intensity,
  hrCap,
}: {
  workoutId: { value: string };
  intensity: { value: number };
  hrCap: { value: string };
}) {
  const preview = useSignal<Workout | null>(null);
  const msg = useSignal<string | null>(null);
  useEffect(() => {
    void loadWorkout(workoutId.value)
      .then((w) => (preview.value = w))
      .catch(() => (preview.value = null));
  }, [workoutId.value]);
  const ftp = profile.value.ftpW ?? guessFtp(profile.value.riderMassKg);
  return (
    <>
      <label>
        Workout
        <select value={workoutId.value} onChange={(e) => (workoutId.value = (e.target as HTMLSelectElement).value)}>
          {workouts.value.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} · {fmtDuration(w.durationS * 1000)}
            </option>
          ))}
        </select>
      </label>
      {preview.value && (
        <>
          <WorkoutChart workout={preview.value} ftpW={ftp} intensityPct={intensity.value} />
          {preview.value.description && <p class="hint">{preview.value.description}</p>}
        </>
      )}
      {!profile.value.ftpW && (
        <p class="hint">FTP not set: targets use an estimate of {ftp} W. Do the ramp test or set FTP in Settings.</p>
      )}
      <div class="form-grid">
        <label class="slider">
          Intensity <b>{intensity.value}%</b>
          <input type="range" min={50} max={130} step={5} value={intensity.value} onInput={(e) => (intensity.value = +(e.target as HTMLInputElement).value)} />
        </label>
        <label>
          Heart-rate cap (bpm, optional)
          <input type="number" min={80} max={200} placeholder="none" value={hrCap.value} onInput={(e) => (hrCap.value = (e.target as HTMLInputElement).value)} />
        </label>
      </div>
      <label>
        Import a Zwift workout (.zwo)
        <input
          type="file"
          accept=".zwo,.xml"
          onChange={async (e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (!f) return;
            try {
              const r = await api.importZwo(await f.text());
              await refreshWorkouts();
              workoutId.value = r.workout.id;
              msg.value = `Imported ${r.workout.name}`;
            } catch (er) {
              msg.value = `Import failed: ${(er as Error).message}`;
            }
          }}
        />
      </label>
      {msg.value && <p class="hint">{msg.value}</p>}
    </>
  );
}

function Setup({ go }: { go: (page: string) => void }) {
  const routeId = useSignal(localStorage.getItem('neutron.lastRoute') ?? 'rolling');
  const mode = useSignal<RideMode>((localStorage.getItem('neutron.lastMode') as RideMode) ?? 'sim');
  const erg = useSignal(150);
  const workoutId = useSignal(localStorage.getItem('neutron.lastWorkout') ?? 'recovery-30');
  const intensity = useSignal(100);
  const hrCap = useSignal('');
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
      <Finished />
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
        <div class="seg">
          {MODES.map((m) => (
            <button key={m.id} class={mode.value === m.id ? 'on' : ''} onClick={() => (mode.value = m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        {mode.value === 'workout' && <WorkoutPicker workoutId={workoutId} intensity={intensity} hrCap={hrCap} />}
        <label>
          {mode.value === 'sim' ? 'Route' : 'Scenery (route shown while you ride)'}
          <select value={routeId.value} onChange={(e) => (routeId.value = (e.target as HTMLSelectElement).value)}>
            {routes.value.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} {r.source !== 'synthetic' ? `· ${fmtKm(r.lengthM, 1)} km · ${r.ascentM} m` : ''}
              </option>
            ))}
          </select>
        </label>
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
        <p class="hint">
          Stand-up prompts: {standUpSettings.value.enabled ? 'on' : 'off'} (<a onClick={() => go('settings')}>change</a>)
        </p>
        {err.value && <div class="warn">{err.value}</div>}
        <div class="btns">
          <button
            class="primary big"
            onClick={async () => {
              err.value = null;
              try {
                localStorage.setItem('neutron.lastRoute', routeId.value);
                localStorage.setItem('neutron.lastMode', mode.value);
                localStorage.setItem('neutron.lastWorkout', workoutId.value);
                const cap = Number(hrCap.value);
                await prepareRide({
                  routeId: routeId.value,
                  mode: mode.value,
                  ergWatts: erg.value,
                  workoutId: workoutId.value,
                  intensityPct: intensity.value,
                  hrCapBpm: Number.isFinite(cap) && cap >= 80 ? cap : undefined,
                });
              } catch (e) {
                err.value = `Could not start: ${(e as Error).message}`;
              }
            }}
          >
            Go to start line
          </button>
        </div>
      </section>
    </div>
  );
}

const DUR_LABEL = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : `${s / 3600} h`);

function pbText(p: PersonalBest): string {
  switch (p.kind) {
    case 'power':
      return `${DUR_LABEL(p.durationS)} power: ${p.value} W${p.previous ? ` (was ${p.previous})` : ''}`;
    case 'distance':
      return `Longest ride: ${fmtKm(p.value, 1)} km`;
    case 'duration':
      return `Longest time: ${fmtDuration(p.value * 1000)}`;
    case 'climb':
      return `Most climbing: ${p.value} m`;
    case 'work':
      return `Most work: ${p.value} kJ`;
  }
}

function Finished() {
  const f = finished.value;
  const savedFtp = useSignal(false);
  if (!f) return null;
  const s = f.record.stats;
  const name = `neutron-${new Date(f.record.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.fit`;
  const powerPbs = (f.pbs ?? []).filter((p) => p.kind === 'power');
  const otherPbs = (f.pbs ?? []).filter((p) => p.kind !== 'power');
  return (
    <section class="card finished">
      <h3>Last ride · {f.record.workout?.name ?? f.record.routeName}</h3>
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
        {f.record.standUp && (
          <div>
            <b>
              {f.record.standUp.completed}/{f.record.standUp.prompted}
            </b>
            stand-ups
          </div>
        )}
      </div>
      {(f.pbs?.length ?? 0) > 0 && (
        <div class="pbs">
          <b>🏆 New personal bests</b>
          <ul class="plain">
            {[...otherPbs, ...powerPbs.slice(-6)].map((p, i) => (
              <li key={i}>{pbText(p)}</li>
            ))}
            {powerPbs.length > 6 && <li class="hint">…and {powerPbs.length - 6} more power bests</li>}
          </ul>
        </div>
      )}
      {f.ftpEstimate != null && (
        <div class="pbs">
          <b>Ramp test result: estimated FTP {f.ftpEstimate} W</b>
          {profile.value.ftpW && <span class="hint"> (current {profile.value.ftpW} W)</span>}
          <div class="btns">
            <button
              class="primary"
              disabled={savedFtp.value}
              onClick={async () => {
                await saveProfile({ ...profile.value, ftpW: f.ftpEstimate! });
                savedFtp.value = true;
              }}
            >
              {savedFtp.value ? 'Saved' : 'Use as my FTP'}
            </button>
          </div>
        </div>
      )}
      <p class="hint">
        Server:{' '}
        {f.upload === 'ok' ? 'saved ✓' : f.upload === 'pending' ? 'uploading…' : `not saved yet (${f.error}); will retry on next start`}
      </p>
      <div class="btns">
        <button class="primary" onClick={() => downloadBytes(f.fit, name, 'application/vnd.ant.fit')}>
          Download FIT
        </button>
        {f.serverId && <a class="button" href={`#rides/${encodeURIComponent(f.serverId)}`}>Details</a>}
        <button onClick={() => (finished.value = null)}>Dismiss</button>
      </div>
    </section>
  );
}

function WorkoutPanel() {
  const s = snap.value;
  const eng = ride.value;
  const w = s?.workout;
  if (!s || !w || !eng?.workout) return null;
  return (
    <div class="workout-panel">
      <div class="wp-row">
        <div class="wp-target">
          {w.done ? (
            <span>Workout complete 🎉</span>
          ) : w.targetW != null ? (
            <>
              <b>{w.targetW}</b> W target{w.hrCapped && <span class="pill error">HR cap</span>}
            </>
          ) : (
            <b>{w.label ?? 'Free ride'}</b>
          )}
        </div>
        <div class="wp-step">
          {!w.done && (
            <>
              <b>{fmtDuration(w.stepRemainingS * 1000)}</b> left in {w.label ?? `step ${w.index + 1}/${w.count}`}
              {w.nextTargetW != null && <span class="hint"> · next {w.nextTargetW} W</span>}
              {w.cadenceRpm && <span class="hint"> · {w.cadenceRpm} rpm</span>}
            </>
          )}
        </div>
        <div class="wp-ctl">
          <button onClick={() => controlAction('down')}>−5%</button>
          <span>{w.intensityPct}%</span>
          <button onClick={() => controlAction('up')}>+5%</button>
          {!w.done && <button onClick={() => controlAction('skip')}>Skip ▸</button>}
        </div>
      </div>
      <WorkoutChart workout={eng.workout} ftpW={w.ftpW} progressS={w.elapsedS} intensityPct={w.intensityPct} height={44} />
    </div>
  );
}

function StandUpOverlay() {
  const p = standUpPrompt.value;
  if (!p) return null;
  return (
    <div class="standup">
      <div class="standup-title">{p.reason === 'climb' ? 'Climb ahead — stand up!' : 'Out of the saddle!'}</div>
      <div class="standup-count">{Math.ceil(p.remainingS)} s</div>
      <div class="hint">
        Score {standUpScore.value.completed}/{standUpScore.value.prompted}
        {standUpScore.value.streak > 1 && ` · streak ${standUpScore.value.streak} 🔥`}
      </div>
      <button onClick={() => controlAction('standup-skip')}>Skip</button>
    </div>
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

  return (
    <div class="ride">
      {route.value && <ProfileView route={route.value} />}
      {s && <Hud s={s} ftp={s.workout?.ftpW ?? profile.value.ftpW} />}
      <WorkoutPanel />
      <StandUpOverlay />
      <div class="ride-controls">
        {s?.state === 'ready' && (
          <button class="primary big" onClick={startRide}>
            Start
          </button>
        )}
        {(s?.state === 'riding' || s?.state === 'paused') && (
          <>
            <button onClick={togglePause}>{s.state === 'paused' ? 'Resume' : 'Pause'}</button>
            <button onClick={() => controlAction('lap')}>Lap</button>
            {s.mode !== 'workout' && (
              <div class="seg small">
                <button class={s.mode === 'sim' ? 'on' : ''} onClick={() => setMode('sim')}>
                  Route
                </button>
                <button class={s.mode === 'erg' ? 'on' : ''} onClick={() => setMode('erg')}>
                  ERG
                </button>
              </div>
            )}
            {s.mode === 'erg' && (
              <>
                <button onClick={() => controlAction('down')}>−10 W</button>
                <span class="erg-target">{s.ergWatts} W</span>
                <button onClick={() => controlAction('up')}>+10 W</button>
              </>
            )}
            {s.mode === 'sim' && <span class="hint">Difficulty {feel.value.difficultyPct}% (↑/↓)</span>}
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
