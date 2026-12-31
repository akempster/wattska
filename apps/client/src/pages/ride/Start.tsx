/** The start screen: setup, route or free-ride start, mode, ghosts, and the devices to ride with. */
import {
  homeWorld,
  courseDirection,
  CURRENCY,
  describePlace,
  fmtCurrency,
  fmtDuration,
  fmtKm,
  guessFtp,
  isFreeRide,
  isReversed,
  priceOfAll,
  type RideGhostChoice,
  type RideMode,
  roadById,
  type World,
  worldOfRoute,
  turnedRound,
  type Workout,
  worldShops,
} from '@wattska/core';
import { bluetoothAvailable } from '@wattska/devices';
import { useSignal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../api.ts';
import {
  activateSetup,
  activeSetup,
  connectBle,
  connectController,
  connectSimulator,
  connectTacxFec,
  devices,
  deviceStates,
  discardRecovered,
  exploration,
  feel,
  freeStart,
  buyRoads,
  gelBalance,
  ghostOffers,
  loadGhostOffers,
  loadWorkout,
  prepareRide,
  profile,
  profileIsDefault,
  recovery,
  refreshWorkouts,
  roadOpen,
  routeLock,
  routes,
  saveFeel,
  saveRecovered,
  setups,
  shopReachable,
  standUpSettings,
  syncPlace,
  trainer,
  updateActiveSetup,
  workouts,
  worldPlace,
} from '../../store.ts';
import { WorkoutChart } from '../../views/Charts.tsx';
import { CourseMap } from '../../views/map/ValleyMap.tsx';
import { Finished } from './Finished.tsx';

const MODES: { id: RideMode; label: string }[] = [
  { id: 'sim', label: 'Route (gradient)' },
  { id: 'erg', label: 'ERG (fixed watts)' },
  { id: 'workout', label: 'Workout' },
];

/** The heart-rate cap as typed, or undefined for none. */
const capOf = (typed: string): number | undefined => (Number(typed) >= 80 ? Number(typed) : undefined);

function WorkoutPicker({
  workoutId,
  intensity,
  hrCap,
  noCap,
}: {
  workoutId: { value: string };
  intensity: { value: number };
  hrCap: { value: string };
  /** Ride a test without the cap, this once. */
  noCap: { value: boolean };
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
      {capOf(hrCap.value) && preview.value?.special === 'ramp-test' && (
        <div class="warn">
          A ramp test goes until you can’t hold it. The cap of {capOf(hrCap.value)} bpm would lower the targets first, and the test couldn’t give an FTP.
          <label class="check">
            <input type="checkbox" checked={noCap.value} onChange={(e) => (noCap.value = (e.target as HTMLInputElement).checked)} />
            Ride this test without the cap
          </label>
        </div>
      )}
      {capOf(hrCap.value) && preview.value?.special === 'ftp-20' && (
        <p class="hint">The cap eases off the warm-up and the 5-minute effort only. In the 20 minutes all-out you set the power, so it can’t hold you back.</p>
      )}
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

export function Setup({ go }: { go: (page: string) => void }) {
  // Keyed on the setup id by the caller, so switching setups reloads these defaults.
  const def = activeSetup.value.ride;
  // A setup may name a course that's still locked: offer the one that's open instead.
  const routeId = useSignal(def.routeId);
  const world = worldOfRoute(routeId.value) ?? homeWorld();
  useEffect(() => {
    if (routeId.value === def.routeId && routeLock(def.routeId)) routeId.value = world.startCourse;
  }, [!!exploration.value]);
  const mode = useSignal<RideMode>(def.mode);
  const erg = useSignal(def.ergWatts);
  const workoutId = useSignal(def.workoutId);
  const intensity = useSignal(def.intensityPct);
  const hrCap = useSignal(def.hrCapBpm ? String(def.hrCapBpm) : '');
  const noCap = useSignal(false);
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
        {mode.value === 'workout' && <WorkoutPicker workoutId={workoutId} intensity={intensity} hrCap={hrCap} noCap={noCap} />}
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
        {routes.value.some((r) => r.id === routeId.value && r.source !== 'synthetic') && (
          <p class="hint">Past the end you can ride on: a round trip goes round again, any other route turns back.</p>
        )}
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
        {isFreeRide(routeId.value) && <FreeRideStart world={world} from={from} turn={turn} />}
        <LockNote world={world} lock={lock} />
        <CourseMap routeId={routeId.value} place={freeStart(world, from.value, turn.value)} />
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
                const cap = capOf(hrCap.value);
                // The setup remembers these choices for next time.
                updateActiveSetup({
                  ride: {
                    ...activeSetup.value.ride,
                    mode: mode.value === 'resistance' ? 'sim' : mode.value,
                    routeId: routeId.value,
                    ergWatts: erg.value,
                    workoutId: workoutId.value,
                    intensityPct: intensity.value,
                    hrCapBpm: cap,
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
                  hrCapBpm: noCap.value && workoutId.value === 'ramp-test' ? undefined : cap,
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
function LockNote({ world: w, lock }: { world: World; lock: ReturnType<typeof routeLock> }) {
  const busy = useSignal(false);
  const err = useSignal<string | null>(null);
  const v = exploration.value;
  if (!v || v.openAll) return null;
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
  const roads = lock.roads;
  const total = priceOfAll(w, v, roads);
  const buyAll = async () => {
    busy.value = true;
    err.value = await buyRoads(roads);
    busy.value = false;
  };
  return (
    <div class="lock-note">
      🔒 <b>Locked.</b> Still needs {lock.roads.map((r) => roadById(w, r).name).join(', ')}: {fmtCurrency(total)} in all. You have {gelBalance.value}.
      {err.value && <div class="hint">{err.value}</div>}
      <div class="btns">
        <button class="primary" disabled={total > gelBalance.value || busy.value} onClick={buyAll}>
          {total > gelBalance.value ? `Not enough ${CURRENCY.many}` : `Unlock for ${fmtCurrency(total)}`}
        </button>
      </div>
      <div class="hint">Or tap a 🔒 price on the map to unlock one road, or ride up to it and pick it at the junction.</div>
    </div>
  );
}

/** Free ride: carry on from where the last one stopped, or set off from a bike shop. */
function FreeRideStart({ world: w, from, turn }: { world: World; from: { value: string }; turn: { value: boolean } }) {
  useEffect(() => {
    void syncPlace(); // another device may have ridden on
  }, []);
  const p = worldPlace.value;
  const shops = worldShops(w);
  const here = p?.world === w.id && roadOpen(p.leg.road) ? p : null;
  const on = shops.some((s) => s.id === from.value && shopReachable(s)) ? from.value : here ? 'last' : (shops[0]?.id ?? 'last');
  // onClick, not onChange: the one shown ticked may only be standing in until the last place is known, and picking it changes nothing.
  return (
    <fieldset class="ghosts">
      <legend>Start from</legend>
      {here && p && (
        <label class="check">
          <input type="radio" name="free-start" checked={on === 'last'} onClick={() => (from.value = 'last')} />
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
          <input type="radio" name="free-start" checked={on === s.id} disabled={!shopReachable(s)} onClick={() => (from.value = s.id)} />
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
