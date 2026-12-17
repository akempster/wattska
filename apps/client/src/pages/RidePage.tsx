import { useSignal, type ReadonlySignal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { CURRENCY, fmtCurrency, priceOfAll, START_COURSE, atShop, unlockedBetween, worldShops, type RiderLook, type LiveGels, type ShopAhead, climbAhead, courseDirection, describePlace, isReversed, roadById, builtInWorld, findClimbs, fmtDuration, fmtKm, guessFtp, isFreeRide, turnedRound, type CareerDelta, type Climb, type GhostState, type Junction, type HudTileId, type RideGhostChoice, type RideMode, type RideSnapshot, type Route, type StandUpPrompt, type ViewId, type Workout } from '@neutron/core';
import { AchievementBadge, LevelBar, recordValue } from '../views/Career.tsx';
import { api, downloadBytes, type PersonalBest } from '../api.ts';
import { bluetoothAvailable } from '@neutron/devices';
import {
  shiftFlash,
  activateSetup,
  activeSetup,
  connectBle,
  connectController,
  connectSimulator,
  connectTacxFec,
  setups,
  updateActiveSetup,
  setRacingLine,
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
  ghostOffers,
  loadGhostOffers,
  freeStart,
  syncPlace,
  worldPlace,
  exploration,
  roadOpen,
  shopReachable,
  routeLock,
  unlockedRoad,
  gelBalance,
  liveGels,
  pickWay,
} from '../store.ts';
import { WorkoutChart } from '../views/Charts.tsx';
import { Hud, shifting } from '../views/Hud.tsx';
import { MaxHrOffer } from '../views/MaxHrOffer.tsx';
import { TestBar, TestRideMarkers } from '../views/TestRide.tsx';
import { BUILD } from '../build.ts';
import { HrZones } from '../views/HrZones.tsx';
import { ChaseView } from '../views/ChaseView.tsx';
import { shopHere, shopOpen, ShopScreen, useShopDoor } from '../views/ShopScreen.tsx';
import { CourseMap, FullMap, MiniMap } from '../views/map/ValleyMap.tsx';
import { gradeColour, ProfileView } from '../views/ProfileView.tsx';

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
        <p class="hint">FTP not set: targets use an estimate of {ftp} W. Do an FTP test (ramp or 20-minute) or set FTP in Settings.</p>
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

/** Pair buttons for the devices the active setup uses that aren't connected yet. */
function SetupDevices({ go }: { go: (page: string) => void }) {
  const want = activeSetup.value.devices;
  const d = devices.value;
  const t = trainer.value;
  const ble = bluetoothAvailable();
  const buttons: preact.JSX.Element[] = [];
  if (!t) {
    if (want.trainer === 'sim')
      buttons.push(<button key="t" onClick={() => connectSimulator()}>Use simulator</button>);
    else
      buttons.push(
        <button key="t" class="primary" disabled={!ble} onClick={() => (want.trainer === 'fec' ? connectTacxFec() : connectBle('trainer'))}>
          Pair trainer{want.trainer === 'fec' ? ' (Tacx FE-C)' : ''}
        </button>,
        <button key="s" onClick={() => connectSimulator()}>Use simulator</button>,
      );
  }
  if (want.hr && !d.hr) buttons.push(<button key="hr" disabled={!ble} onClick={() => connectBle('hr')}>Pair heart rate</button>);
  if (want.cadence && !d.cadence)
    buttons.push(<button key="cad" disabled={!ble} onClick={() => connectBle('cadence')}>Pair cadence</button>);
  if (want.controller && !d.controller)
    buttons.push(<button key="click" disabled={!ble} onClick={() => connectController()}>Pair Zwift Click</button>);
  return (
    <div class="device-summary">
      Trainer: {t ? `${t.name} (${deviceStates.value.trainer})` : 'none'} · HR: {d.hr?.name ?? 'none'} · Cadence:{' '}
      {d.cadence?.name ?? 'none'}
      {(want.controller || d.controller) && <> · Click: {d.controller?.name ?? 'none'}</>}
      {buttons.length > 0 && (
        <div class="btns">
          {buttons}
          <button onClick={() => go('devices')}>Devices page</button>
        </div>
      )}
    </div>
  );
}

function SetupPicker({ go }: { go: (page: string) => void }) {
  if (setups.value.length < 2)
    return (
      <p class="hint">
        Setup: {activeSetup.value.name} (<a onClick={() => go('settings/setups')}>add setups</a>)
      </p>
    );
  return (
    <label>
      Setup
      <select value={activeSetup.value.id} onChange={(e) => activateSetup((e.target as HTMLSelectElement).value)}>
        {setups.value.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Setup({ go }: { go: (page: string) => void }) {
  // Keyed on the setup id by the caller, so switching setups reloads these defaults.
  const def = activeSetup.value.ride;
  // A setup may name a course that's still locked: offer the one that's open instead.
  const routeId = useSignal(def.routeId);
  useEffect(() => {
    if (routeId.value === def.routeId && routeLock(def.routeId)) routeId.value = START_COURSE;
  }, [!!exploration.value]);
  const mode = useSignal<RideMode>(def.mode);
  const erg = useSignal(def.ergWatts);
  const workoutId = useSignal(def.workoutId);
  const intensity = useSignal(def.intensityPct);
  const hrCap = useSignal(def.hrCapBpm ? String(def.hrCapBpm) : '');
  const ghosts = useSignal<RideGhostChoice>(def.ghosts);
  const line = useSignal(def.racingLine);
  const from = useSignal('last');
  const turn = useSignal(false);
  const err = useSignal<string | null>(null);
  const t = trainer.value;
  const lock = routeLock(routeId.value);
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
        <SetupPicker go={go} />
        <SetupDevices go={go} />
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
          <select
            value={courseDirection(routeId.value, false) ?? routeId.value}
            onChange={(e) => {
              const id = (e.target as HTMLSelectElement).value;
              // Keep the direction when going from one course to another.
              routeId.value = courseDirection(id, isReversed(routeId.value)) ?? id;
            }}
          >
            {routes.value.filter((r) => !isReversed(r.id)).map((r) => (
              <option key={r.id} value={r.id}>
                {routeLock(r.id) ? '🔒 ' : ''}
                {r.name} {r.source !== 'synthetic' ? `· ${fmtKm(r.lengthM, 1)} km · ${r.ascentM} m` : ''}
              </option>
            ))}
          </select>
        </label>
        {courseDirection(routeId.value, true) && (
          <label class="check">
            <input
              type="checkbox"
              checked={isReversed(routeId.value)}
              onChange={(e) => (routeId.value = courseDirection(routeId.value, (e.target as HTMLInputElement).checked)!)}
            />
            Ride it in reverse <span class="hint">(with its own bests and ghosts)</span>
          </label>
        )}
        {isFreeRide(routeId.value) && <FreeRideStart from={from} turn={turn} />}
        <LockNote lock={lock} />
        <CourseMap routeId={routeId.value} place={freeStart(from.value, turn.value)} />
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
        {mode.value === 'sim' && !isFreeRide(routeId.value) && <GhostPicker routeId={routeId.value} choice={ghosts} />}
        {mode.value === 'sim' && (
          <label class="check">
            <input type="checkbox" checked={line.value} onChange={(e) => (line.value = (e.target as HTMLInputElement).checked)} />
            Follow the racing line (3D view; Left/Right switch lanes)
          </label>
        )}
        <p class="hint">
          Stand-up prompts: {standUpSettings.value.enabled ? 'on' : 'off'} (<a onClick={() => go('settings')}>change</a>)
        </p>
        {err.value && <div class="warn">{err.value}</div>}
        <div class="btns">
          <button
            class="primary big"
            disabled={!!lock}
            onClick={async () => {
              err.value = null;
              try {
                const cap = Number(hrCap.value);
                // The setup remembers these choices for next time.
                updateActiveSetup({
                  ride: {
                    ...activeSetup.value.ride,
                    mode: mode.value === 'resistance' ? 'sim' : mode.value,
                    routeId: routeId.value,
                    ergWatts: erg.value,
                    workoutId: workoutId.value,
                    intensityPct: intensity.value,
                    hrCapBpm: Number.isFinite(cap) && cap >= 80 ? cap : undefined,
                    ghosts: ghosts.value,
                    racingLine: line.value,
                  },
                });
                await prepareRide({
                  routeId: routeId.value,
                  mode: mode.value,
                  ergWatts: erg.value,
                  workoutId: workoutId.value,
                  intensityPct: intensity.value,
                  hrCapBpm: Number.isFinite(cap) && cap >= 80 ? cap : undefined,
                  ghosts: ghosts.value,
                  from: from.value,
                  turnRound: turn.value,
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

/** What's in the rider's pocket, and what a locked route still needs. */
function LockNote({ lock }: { lock: ReturnType<typeof routeLock> }) {
  const v = exploration.value;
  if (!v || v.openAll) return null;
  const w = builtInWorld();
  if (!lock)
    return (
      <p class="gel-balance">
        <span class="gel-pill">
          <b>{gelBalance.value}</b> {CURRENCY.many}
        </span>{' '}
        <span class="hint">to unlock roads with</span>
      </p>
    );
  if ('own' in lock)
    return (
      <div class="lock-note">
        🔒 Your own routes open with the second region, which isn't built yet. <a href="#settings/exploring">Unlock everything</a> to ride them now.
      </div>
    );
  return (
    <div class="lock-note">
      🔒 <b>Locked.</b> Still needs {lock.roads.map((r) => roadById(w, r).name).join(', ')}: {fmtCurrency(priceOfAll(w, v, lock.roads))} in all. You have {gelBalance.value}.
      <div class="hint">To unlock a road, ride up to it with enough {CURRENCY.many} and pick it at the junction (tap it, or Left / Right).</div>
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
  // With the career summary below, distance/time/climb/work bests show there as records.
  const otherPbs = f.career ? [] : (f.pbs ?? []).filter((p) => p.kind !== 'power');
  const test = !!f.record.test;
  return (
    <section class="card finished">
      <h3>
        {test ? 'Test ride' : 'Last ride'} · {f.record.workout?.name ?? f.record.routeName}
      </h3>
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
      {otherPbs.length + powerPbs.length > 0 && (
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
      {test && <TestRideMarkers key={f.record.id} r={f.record} app={BUILD.version} />}
      {f.career && <CareerGains d={f.career} />}
      {f.earned && !exploration.value?.openAll && (
        <div class="pbs">
          <b>+{fmtCurrency(f.earned.total)}</b>
          <span class="hint"> · you have {exploration.value ? fmtCurrency(gelBalance.value) : '…'}</span>
          <ul class="plain">
            {f.earned.firsts.map((x) => (
              <li key={x.course}>
                First time round {x.name}: {x.amount}
              </li>
            ))}
            <li>Distance and climbing: {f.earned.ride}</li>
          </ul>
        </div>
      )}
      {f.ftpEstimate != null && (
        <div class="pbs">
          <b>FTP test result: estimated FTP {f.ftpEstimate} W</b>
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
      <MaxHrOffer bpm={f.hrPeak} where="This ride" />
      {!test && profile.value.maxHrBpm && f.record.samples.some((x) => x.heartRateBpm != null) && (
        <div class="pbs">
          <b>Time in heart-rate zones</b>
          <HrZones hr={f.record.samples.map((x) => x.heartRateBpm)} maxHrBpm={profile.value.maxHrBpm} />
        </div>
      )}
      <p class="hint">
        Server:{' '}
        {f.upload === 'ok' ? (test ? 'saved with the test rides ✓' : 'saved ✓') : f.upload === 'pending' ? 'uploading…' : `not saved yet (${f.error}); will retry on next start`}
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

/** Minutes-left marks on the countdown bar (only those shorter than the step). */
const MARKS_MIN = [15, 10, 5, 1];
/** How long a "10 min left" call-out stays up after a mark passes. */
const MARK_CALL_S = 5;

function WorkoutPanel({ s, workout, controls, chart }: { s: RideSnapshot | null; workout: Workout | null; controls: boolean; chart: boolean }) {
  const w = s?.workout;
  if (!s || !w) return null;
  const total = w.stepElapsedS + w.stepRemainingS;
  // Just passed a mark: say so for a few seconds.
  const passed = MARKS_MIN.find((m) => m * 60 < total && w.stepRemainingS <= m * 60 && w.stepRemainingS > m * 60 - MARK_CALL_S);
  return (
    <>
      <div class="workout-panel">
        <div class="wp-row">
          <div class="wp-target">
            {w.done ? (
              <span>Workout complete 🎉</span>
            ) : w.targetW != null ? (
              <>
                <b>{w.targetW}</b> W{w.label && <span class="hint"> · {w.label}</span>}
                {w.hrCapped && <span class="pill error">HR cap</span>}
              </>
            ) : (
              <b class="wp-free">{w.label ?? 'Free ride'}</b>
            )}
          </div>
          {!w.done && (
            <div class="wp-step">
              <b>{fmtDuration(w.stepRemainingS * 1000)}</b>
              {w.nextTargetW != null && <span class="hint"> · next {w.nextTargetW} W</span>}
              {w.cadenceRpm && <span class="hint"> · {w.cadenceRpm} rpm</span>}
            </div>
          )}
          <div class="wp-ctl">
            {controls ? (
              <>
                <button onClick={() => controlAction('down')}>−5%</button>
                <span>{w.intensityPct}%</span>
                <button onClick={() => controlAction('up')}>+5%</button>
                {!w.done && <button onClick={() => controlAction('skip')}>Skip ▸</button>}
              </>
            ) : (
              <span>{w.intensityPct}%</span>
            )}
          </div>
        </div>
        {passed != null && (
          <div class="wp-mark-call" role="status">
            {passed === 1 ? 'Last minute!' : `${passed} minutes left`}
          </div>
        )}
        {chart && workout && <WorkoutChart workout={workout} ftpW={w.ftpW} progressS={w.elapsedS} intensityPct={w.intensityPct} height={44} />}
      </div>
      {!w.done && total > 0 && <StepCountdown total={total} remaining={w.stepRemainingS} />}
    </>
  );
}

/** Time left in the step as a bar on the screen edge (right in portrait, bottom in landscape), with minute marks. */
function StepCountdown({ total, remaining }: { total: number; remaining: number }) {
  const left = Math.max(0, Math.min(1, remaining / total));
  const marks = MARKS_MIN.filter((m) => m * 60 < total);
  const near = marks.find((m) => remaining <= m * 60 && remaining > m * 60 - 30);
  return (
    <div class="step-countdown" aria-hidden="true">
      <div class={`sc-fill${remaining <= 60 ? ' last' : ''}`} style={{ '--left': left } as Record<string, number>} />
      {marks.map((m) => (
        <div key={m} class={`sc-mark${remaining <= m * 60 ? ' passed' : ''}${near === m ? ' now' : ''}`} style={{ '--at': (m * 60) / total } as Record<string, number>}>
          <span>{m}</span>
        </div>
      ))}
    </div>
  );
}

function StandUpOverlay({
  p,
  score,
  controls,
}: {
  p: StandUpPrompt | null;
  score: { completed: number; prompted: number; streak: number };
  controls: boolean;
}) {
  if (!p) return null;
  return (
    <div class="standup">
      <div class="standup-title">{p.reason === 'climb' ? 'Climb ahead — stand up!' : 'Out of the saddle!'}</div>
      <div class="standup-count">{Math.ceil(p.remainingS)} s</div>
      <div class="hint">
        Score {score.completed}/{score.prompted}
        {score.streak > 1 && ` · streak ${score.streak} 🔥`}
      </div>
      {controls && <button onClick={() => controlAction('standup-skip')}>Skip</button>}
    </div>
  );
}

/** Free ride: carry on from where the last one stopped, or set off from a bike shop. */
function FreeRideStart({ from, turn }: { from: { value: string }; turn: { value: boolean } }) {
  useEffect(() => {
    void syncPlace(); // another device may have ridden on
  }, []);
  const p = worldPlace.value;
  const w = builtInWorld();
  const shops = worldShops(w);
  const here = p && roadOpen(p.leg.road) ? p : null;
  const on = shops.some((s) => s.id === from.value && shopReachable(s)) ? from.value : here ? 'last' : shops[0]!.id;
  return (
    <fieldset class="ghosts">
      <legend>Start from</legend>
      {here && p && (
        <label class="check">
          <input type="radio" name="free-start" checked={on === 'last'} onChange={() => (from.value = 'last')} />
          <span>
            Where you stopped{' '}
            <span class="hint">
              ({describePlace(turn.value ? turnedRound(p) : p)} · {new Date(p.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})
            </span>
          </span>
        </label>
      )}
      {shops.map((s) => (
        <label key={s.id} class="check">
          <input type="radio" name="free-start" checked={on === s.id} disabled={!shopReachable(s)} onChange={() => (from.value = s.id)} />
          <span>
            {shopReachable(s) ? '' : '🔒 '}
            {s.name}{' '}
            <span class="hint">
              ({w.nodes.find((n) => n.id === s.near)!.name})
            </span>
          </span>
        </label>
      ))}
      {on === 'last' && (
        <label class="check">
          <input type="checkbox" checked={turn.value} onChange={(e) => (turn.value = (e.target as HTMLInputElement).checked)} />
          Set off the other way
        </label>
      )}
      <p class="hint">No set course: straight on at each junction unless you choose with Left / Right. The next free ride carries on from where you stop.</p>
    </fieldset>
  );
}

/** Choose who rides with you: your best and last ride on this route, and a pace bot. */
function GhostPicker({ routeId, choice }: { routeId: string; choice: { value: RideGhostChoice } }) {
  useEffect(() => {
    void loadGhostOffers(routeId);
  }, [routeId]);
  const offers = ghostOffers.value?.routeId === routeId ? ghostOffers.value.ghosts : null;
  const best = offers?.find((o) => o.kind === 'pr');
  const last = offers?.find((o) => o.kind === 'self') ?? (best?.label.includes('last') ? best : undefined);
  const c = choice.value;
  const set = (patch: Partial<RideGhostChoice>) => (choice.value = { ...c, ...patch });
  const desc = (o: { date?: string; movingS: number; distanceM: number; avgPowerW?: number }) =>
    `${o.date ? new Date(o.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' · ' : ''}${fmtKm(o.distanceM, 1)} km in ${fmtDuration(o.movingS * 1000)}${o.avgPowerW ? ` · ${Math.round(o.avgPowerW)} W` : ''}`;
  return (
    <fieldset class="ghosts">
      <legend>Ghosts</legend>
      <label class="check">
        <input type="checkbox" checked={c.best} onChange={(e) => set({ best: (e.target as HTMLInputElement).checked })} />
        Your best {best ? <span class="hint">({desc(best)})</span> : <span class="hint">(none yet: needs a ride covering most of this route)</span>}
      </label>
      <label class="check">
        <input type="checkbox" checked={c.last} onChange={(e) => set({ last: (e.target as HTMLInputElement).checked })} />
        Your last ride {last ? <span class="hint">({desc(last)})</span> : <span class="hint">(none yet)</span>}
      </label>
      <label class="check">
        <input type="checkbox" checked={c.botW > 0} onChange={(e) => set({ botW: (e.target as HTMLInputElement).checked ? (profile.value.ftpW ? Math.round((profile.value.ftpW * 0.75) / 5) * 5 : 180) : 0 })} />
        Pace bot
        {c.botW > 0 && (
          <>
            {' '}at{' '}
            <WattsInput value={c.botW} min={50} max={1500} onCommit={(w) => set({ botW: w })} />{' '}
            W
          </>
        )}
      </label>
    </fieldset>
  );
}

/**
 * A watts box you can type into freely: the text is only taken as the new value
 * once it is in range, and an out-of-range entry snaps back when you leave the box.
 */
function WattsInput({ value, min, max, onCommit }: { value: number; min: number; max: number; onCommit: (w: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (+text !== value) setText(String(value));
  }, [value]);
  const valid = (t: string) => t.trim() !== '' && Number.isFinite(+t) && +t >= min && +t <= max;
  return (
    <input
      class="watts"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={5}
      value={text}
      onInput={(e) => {
        const t = (e.target as HTMLInputElement).value;
        setText(t);
        if (valid(t)) onCommit(Math.round(+t));
      }}
      onBlur={() => {
        if (!valid(text)) setText(String(value));
      }}
    />
  );
}

const climbCache = new WeakMap<Route, Climb[]>();

/** "Climb in 400 m: 2.0 km at 6.8 %", then progress to the top once on it. */
function ClimbCallout({ route, d }: { route: Route; d: number }) {
  let climbs = climbCache.get(route);
  if (!climbs) climbCache.set(route, (climbs = findClimbs(route)));
  const c = climbAhead(route, climbs, d, 2000);
  if (!c) return null;
  const dist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
  const pct = `${(c.avgGrade * 100).toFixed(1)} %`;
  const colour = gradeColour(c.avgGrade);
  const f = c.onClimb ? Math.min(1, Math.max(0, 1 - c.toTopM / c.lengthM)) : 0;
  return (
    <div class="climb-callout">
      <span class="dot" style={{ background: colour }} />
      {c.onClimb ? (
        <span>
          <b>{dist(c.toTopM)}</b> to the top · avg {pct}
        </span>
      ) : (
        <span>
          Climb in <b>{dist(c.toStartM)}</b>: {dist(c.lengthM)} at {pct}
        </span>
      )}
      {c.onClimb && (
        <span class="bar">
          <span style={{ width: `${f * 100}%`, background: colour }} />
        </span>
      )}
    </div>
  );
}

/** Show the start/finish line coming up from this far out. */
const FINISH_NOTICE_M = 1000;
/** And the lap just done for this long after it. */
const LAP_DONE_S = 12;

/** On a loop or a world course: the start/finish line coming up, then the lap just finished. */
function FinishCallout({ f }: { f: NonNullable<RideSnapshot['finish']> }) {
  if (f.sinceLineS != null && f.sinceLineS < LAP_DONE_S && f.lastLapS != null)
    return (
      <div class="climb-callout finish-callout">
        <span class="chequer-dot" />
        <span>
          <b>Lap {f.lap - 1} done</b> in {fmtDuration(f.lastLapS * 1000)} · lap {f.lap} under way
        </span>
      </div>
    );
  if (f.toM == null || f.toM > FINISH_NOTICE_M) return null;
  return (
    <div class="climb-callout finish-callout">
      <span class="chequer-dot" />
      <span>
        Start/finish in <b>{Math.max(10, Math.round(f.toM / 10) * 10)} m</b> · end of lap {f.lap}
      </span>
    </div>
  );
}

/** The coming junction: the ways on, left to right, with your choice lit up. */
function JunctionCallout({ j, d, controls }: { j: Junction; d: number; controls: boolean }) {
  const arrow = (turn: number) => (turn < -2.2 ? '↰' : turn < -0.35 ? '←' : turn > 2.2 ? '↱' : turn > 0.35 ? '→' : '↑');
  const toGo = Math.max(0, j.atD - d);
  // The courses each way leads to: only while you're picking one, not while you're following one.
  const onCourse = j.options.some((o) => o.course);
  return (
    <div class="junction-callout">
      <div class="where">
        {j.name} in <b>{toGo >= 1000 ? `${(toGo / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(toGo / 10) * 10)} m`}</b>
        {controls && <span class="hint"> · tap, or Left / Right, to choose</span>}
        {controls && j.options.some((o) => o.locked) && <span class="hint"> · you have {fmtCurrency(gelBalance.value)}</span>}
      </div>
      <div class="ways">
        {j.options.map((o, i) => {
          const shut = !!o.locked && !o.locked.afford;
          // On the rider's own screen each way is a button: tapping it picks it (a road you can't afford can't be picked).
          const Way = controls ? 'button' : 'span';
          const tap = controls ? { type: 'button' as const, disabled: shut, onClick: () => pickWay(i), 'aria-pressed': i === j.choice } : {};
          return (
            <Way key={`${o.leg.road}${o.turnBack ?? ''}`} class={`way${i === j.choice ? ' on' : ''}${shut ? ' shut' : ''}`} {...tap}>
              <span class="arrow">{o.locked && !o.locked.afford ? '🔒' : o.turnBack ? '⟲' : arrow(o.turn)}</span> {o.turnBack ? 'Turn round' : o.shop ? `🚲 ${o.road}` : o.road}{' '}
              <span class="to">{o.shop ? 'bike shop' : `to ${o.toward}`}</span>
              {o.locked && (
                <span class="price">
                  {o.locked.afford ? (i === j.choice ? `Unlocks for ${fmtCurrency(o.locked.price)}` : `🔒 ${fmtCurrency(o.locked.price)}`) : `${fmtCurrency(o.locked.price)} to unlock`}
                </span>
              )}
              {o.course && <span class="course" title="Your course">★</span>}
              {o.starts && !onCourse && <span class="starts">{o.starts.join(' · ')}</span>}
            </Way>
          );
        })}
      </div>
    </div>
  );
}

/** A bike shop's door coming up at the end of its lane, on your left or right. */
function ShopCallout({ shop, controls }: { shop: ShopAhead; controls: boolean }) {
  return (
    <div class="climb-callout shop-callout">
      <span aria-hidden="true">🚲</span>
      <span>
        <b>{shop.name}</b> {atShop(shop) ? 'here' : `in ${Math.max(10, Math.round(shop.inM / 10) * 10)} m`}, on your {shop.side < 0 ? 'left' : 'right'}
        {controls && shop.inM > 1 && <span class="hint"> · the bike stops at the door</span>}
      </span>
    </div>
  );
}

/** Gap to each ghost: positive = ghost ahead of you. */
function GhostBar({ ghosts }: { ghosts: GhostState[] }) {
  return (
    <div class="ghost-bar">
      {ghosts.map((g) => {
        const ahead = g.gapS > 0.5;
        const behind = g.gapS < -0.5;
        return (
          <span key={g.id} class={`ghost-gap ${g.kind} ${ahead ? 'ahead' : behind ? 'behind' : ''}`}>
            {g.label} <b>{ahead ? '+' : behind ? '−' : '±'}{fmtGap(Math.abs(g.gapS))}</b>
          </span>
        );
      })}
    </div>
  );
}

function fmtGap(s: number): string {
  const r = Math.round(s);
  if (r < 60) return `${r} s`;
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}

/**
 * What the ride screen shows: the profile racer, HUD, climb and ghost callouts,
 * workout panel and stand-up prompt. Shared by this device's ride and by a
 * watch screen following a ride on another device (`controls` off, and its own
 * snapshot `source`).
 */
export function RideScene({
  s,
  route,
  ftpW,
  hud,
  workout,
  standUp,
  standUpScore,
  controls,
  source,
  standing,
  view,
  gearTile = true,
  look,
  gels,
}: {
  view: ViewId;
  /** Show the gear in the HUD (off while the on-screen shift buttons show it). */
  gearTile?: boolean;
  s: RideSnapshot | null;
  route: Route | null;
  ftpW: number | null;
  hud: HudTileId[];
  workout: Workout | null;
  standUp: StandUpPrompt | null;
  standUpScore: { completed: number; prompted: number; streak: number };
  controls: boolean;
  source?: ReadonlySignal<RideSnapshot | null>;
  standing?: ReadonlySignal<boolean>;
  /** How the rider looks; left out, as this device's rider. */
  look?: RiderLook;
  /** Gels to spend; left out, this device's. */
  gels?: LiveGels | null;
}) {
  const g = gels !== undefined ? gels : liveGels.value;
  return (
    <>
      {route &&
        (view === 'chase' ? (
          <ChaseView route={route} source={source} standing={standing} look={look} />
        ) : (
          <ProfileView route={route} source={source} standing={standing} look={look} />
        ))}
      {s && <Hud s={s} ftp={ftpW ?? undefined} tiles={hud} gear={gearTile} />}
      <div class="ride-mid">
        <WorkoutPanel s={s} workout={workout} controls={controls} chart={view !== 'chase'} />
        {controls && <UnlockNote />}
        {g && <GelAwardNote g={g} />}
        {s?.nav?.junction && <JunctionCallout j={s.nav.junction} d={s.distanceM} controls={controls} />}
        {s?.nav?.shop && s.nav.shop.inM > -10 && <ShopCallout shop={s.nav.shop} controls={controls} />}
        {s?.finish && <FinishCallout f={s.finish} />}
        {s && route && <ClimbCallout route={route} d={s.distanceM} />}
        {s && s.ghosts.length > 0 && <GhostBar ghosts={s.ghosts} />}
      </div>
      {g && s?.nav && <GelCount g={g} />}
      <MiniMap route={route} source={source} />
      <StandUpOverlay p={standUp} score={standUpScore} controls={controls} />
      <FullMap route={route} source={source} />
    </>
  );
}

/** Switch between the 2D profile racer and the 3D chase cam mid-ride. */
export function ViewToggle({ view, set }: { view: ViewId; set: (v: ViewId) => void }) {
  const three = view === 'chase';
  return (
    <button class="small" onClick={() => set(three ? 'profile' : 'chase')} title={three ? 'Switch to the 2D profile view' : 'Switch to the 3D chase view'}>
      {three ? '2D' : '3D'}
    </button>
  );
}

function Riding() {
  // With a remote (Zwift Click) the gear shows in the HUD; without one, shift buttons on screen show it.
  const remoteOn = deviceStates.value.controller === 'connected';
  const s = snap.value;
  const eng = ride.value!;
  const route = useSignal<Route | null>(null);
  const confirmEnd = useSignal(false);
  const shop = shopHere(s);
  useShopDoor(s);

  useEffect(() => {
    void loadRoute(eng.route.id).then((r) => (route.value = r));
  }, [eng]);

  return (
    <div class="ride">
      <RideScene
        view={activeSetup.value.view}
        s={s}
        route={eng.nav ? eng.route : route.value}
        ftpW={s?.workout?.ftpW ?? profile.value.ftpW ?? null}
        hud={activeSetup.value.hud}
        workout={eng.workout ?? null}
        standUp={standUpPrompt.value}
        standUpScore={standUpScore.value}
        controls
        gearTile={remoteOn}
      />
      <ShiftFlash />
      <div class="ride-controls">
        <ViewToggle view={activeSetup.value.view} set={(view) => updateActiveSetup({ view })} />
        {activeSetup.value.view === 'chase' && eng.mode === 'sim' && (
          <button
            class={`small${eng.racingLine ? ' on' : ''}`}
            onClick={() => setRacingLine(!eng.racingLine)}
            title={eng.racingLine ? 'Following the racing line; Left/Right or tap to steer by lane' : 'Follow the racing line'}
          >
            Line
          </button>
        )}
        {s?.state === 'ready' && (
          <button class="primary big" onClick={startRide}>
            Start
          </button>
        )}
        {shop && <button onClick={() => (shopOpen.value = true)}>🚲 {shop}</button>}
        {(s?.state === 'riding' || s?.state === 'paused') && (
          <>
            <button onClick={togglePause}>{s.state === 'paused' ? 'Resume' : 'Pause'}</button>
            <button onClick={() => controlAction('lap')}>Lap</button>
            {s.turnRound && (
              <button
                disabled={s.turnRound !== 'ok'}
                title={s.turnRound === 'junction' ? 'Too close to a junction' : s.turnRound === 'soon' ? 'Ride on a little first' : 'Head back the way you came'}
                onClick={() => controlAction('turn-round')}
              >
                ⟲ {s.turnRound === 'junction' ? 'No turning at a junction' : 'Turn round'}
              </button>
            )}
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
            {shifting(s) && (!remoteOn || activeSetup.value.ride.gearButtons) && (
              <>
                <button onClick={() => controlAction('down')} aria-label="Shift to an easier gear">
                  − Gear
                </button>
                <span class="erg-target">Gear {s.gear!.n}</span>
                <button onClick={() => controlAction('up')} aria-label="Shift to a harder gear">
                  Gear +
                </button>
              </>
            )}
            {s.mode === 'sim' && !s.gear && <span class="hint">Difficulty {feel.value.difficultyPct}% (↑/↓)</span>}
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
        {s && <TestBar s={s} />}
      </div>
      {shop && shopOpen.value && <ShopScreen name={shop} />}
      {!trainer.value && <div class="toast">No trainer connected: power will read 0.</div>}
    </div>
  );
}

export function RidePage({ go }: { go: (page: string) => void }) {
  return ride.value ? <Riding /> : <Setup key={activeSetup.value.id} go={go} />;
}

/** "Coast road unlocked", for a few seconds after riding onto it. */
const UNLOCK_SHOWN_MS = 6000;
const AWARD_SHOWN_MS = 7000;
const ADDED_SHOWN_MS = 2500;

/** Re-render once `ms` after `at`, so something shown for a while goes away. */
function useExpiry(at: number | undefined, ms: number): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    if (at == null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, at + ms - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [at]);
  return at != null && Date.now() - at < ms;
}

/** Gels to spend, beside the map, with a quick "+3" as the ride earns a little. */
function GelCount({ g }: { g: LiveGels }) {
  const a = g.award;
  const fresh = useExpiry(a?.at, ADDED_SHOWN_MS);
  return (
    <div class={`gel-count${fresh ? ' fresh' : ''}`} role="status" aria-label={`${fmtCurrency(g.balance)} to spend`}>
      <b>{g.balance}</b> {CURRENCY.many}
      {fresh && a && <span class="added">+{a.total}</span>}
    </div>
  );
}

/** A first time round a course: worth a moment on screen. */
function GelAwardNote({ g }: { g: LiveGels }) {
  const a = g.award;
  const shown = useExpiry(a?.at, AWARD_SHOWN_MS);
  if (!shown || !a?.firsts.length) return null;
  return (
    <div class="climb-callout gel-award" role="status">
      <span aria-hidden="true">🏁</span>
      <b>First time round {a.firsts.join(' and ')}</b>
      <span class="gain">+{fmtCurrency(a.total)}</span>
    </div>
  );
}
function UnlockNote() {
  const u = unlockedRoad.value;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!u) return;
    const t = setTimeout(() => tick((n) => n + 1), UNLOCK_SHOWN_MS + 50);
    return () => clearTimeout(t);
  }, [u?.at]);
  if (!u || Date.now() - u.at > UNLOCK_SHOWN_MS) return null;
  return (
    <div class="climb-callout unlock-note" role="status">
      <span aria-hidden="true">🔓</span>
      <b>{u.name} unlocked</b>
      <span class="hint">{u.price ? `−${fmtCurrency(u.price)} · ${fmtCurrency(gelBalance.value)} left` : 'for this test ride only'}</span>
    </div>
  );
}

/** Brief "▲ 15 · Click up" after each shift, so you learn which button does what. */
function ShiftFlash() {
  const f = shiftFlash.value;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!f) return;
    const t = setTimeout(() => tick((n) => n + 1), 1300);
    return () => clearTimeout(t);
  }, [f?.at]);
  if (!f || Date.now() - f.at > 1200) return null;
  return (
    <div class={`shift-flash${f.limit ? ' limit' : ''}`} key={f.at} role="status">
      <span class="shift-arrow">{f.dir > 0 ? '▲' : '▼'}</span>
      <span class="shift-gear">{f.gear}</span>
      <span class="shift-by">{f.limit ? (f.dir > 0 ? 'hardest gear' : 'easiest gear') : f.by}</span>
    </div>
  );
}

/** XP, level, achievements and records this ride earned. */
function CareerGains({ d }: { d: CareerDelta }) {
  const levelUp = d.level.n > d.levelBefore;
  const stock = unlockedBetween(d.levelBefore, d.level.n);
  const records = [...d.newRecords.map((r) => ({ ...r, scope: 'all time' })), ...d.newYearRecords.map((r) => ({ ...r, scope: 'past 12 months' }))];
  return (
    <div class="career-gains">
      {levelUp && <div class="level-up">⬆ Level {d.level.n}!</div>}
      {stock.length > 0 && <p class="hint">New at the bike shops: {stock.map((i) => i.name.toLowerCase()).join(', ')}</p>}
      <LevelBar
        level={d.level}
        gained={d.xpGained}
        parts={[
          `${d.xp.base} riding`,
          d.xp.effort ? `${d.xp.effort} hard effort` : '',
          d.xp.achievements ? `${d.xp.achievements} achievements` : '',
        ]
          .filter(Boolean)
          .join(' + ')}
      />
      {d.newAchievements.length > 0 && (
        <div class="badges">
          {d.newAchievements.map((a) => (
            <AchievementBadge key={a.id} a={a} />
          ))}
        </div>
      )}
      {records.length > 0 && (
        <ul class="plain">
          {records.map((r) => (
            <li key={`${r.id}-${r.scope}`}>
              ⭐ {r.label}: <b>{recordValue(r)}</b> <span class="hint">({r.scope}{r.previous != null ? `, was ${recordValue({ kind: r.kind, value: r.previous })}` : ''})</span>
            </li>
          ))}
        </ul>
      )}
      <a href="#career">Career →</a>
    </div>
  );
}
