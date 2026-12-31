/** The ride: setting it up, the loop that runs it, and finishing it. */
import {
  ASLEEP_MS,
  CommandThrottle,
  fmtCurrency,
  gradeAt,
  homeWorld,
  isFreeRide,
  worldById,
  RideEarner,
  RideEngine,
  type RideGhostChoice,
  type RideMode,
  type RideRecord,
  RoadAccess,
  StandUpCoach,
  type TestSource,
  WorldNav,
} from '@wattska/core';
import { kv } from '../idb.ts';
import { rider } from '../rider.ts';
import { MAX_CATCH_UP_MS, onSimulator, resetClock, rideNow, setWarp, warp, WARP_STEP_MS } from './clock.ts';
import { pollGamepads } from './controls.ts';
import { exploration, rideGels, roadBought, routeLock, unlockedRoad } from './exploring.ts';
import { freeStart } from './freeRide.ts';
import { loadGhostOffers, loadRoute, loadWorkout } from './library.ts';
import { refreshProfile } from './profile.ts';
import { publishLive } from './live.ts';
import { log } from './log.ts';
import { rewardsOnRide, startRewards } from './rewards.ts';
import { segmentsOnRide, startSegments } from './segments.ts';
import { saveRecord } from './saving.ts';
import { activeSetup, feel, standUpSettings } from './setups.ts';
import { finished, lastCommand, live, profile, ride, snap, standUpPrompt, standUpScore, trainer } from './state.ts';
import { sendRideTrace } from './tracing.ts';

export const throttle = new CommandThrottle(750, 10000);
let loop: ReturnType<typeof setInterval> | null = null;
let wakeLock: WakeLockSentinel | null = null;
let lastCheckpoint = 0;

async function keepAwake(on: boolean): Promise<void> {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* not allowed / unsupported */
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ride.value?.state === 'riding') void keepAwake(true);
});

export interface RideSetup {
  routeId: string;
  mode: RideMode;
  ergWatts: number;
  workoutId?: string;
  intensityPct?: number;
  hrCapBpm?: number;
  ghosts?: RideGhostChoice;
  /** Free ride: 'last' for where the last one stopped (the default), or a bike shop's id. */
  from?: string;
  /** Free ride: set off the other way. (A course the other way round is a route of its own.) */
  turnRound?: boolean;
}

export let coach: StandUpCoach | null = null;
/** This ride's roads and what it has earned so far (none on a test ride or with everything open). */
let rideAccess: RoadAccess | null = null;
let earner: RideEarner | null = null;
let earnCheckedAt = 0;

/** Credit Gels earned on the ride so far: at each junction and the end of a lap, and a first time round at once. */
function earnOnRide(eng: RideEngine, real: number): void {
  if (!earner || !eng.nav || eng.test || eng.state === 'ready' || real - earnCheckedAt < 1000) return;
  earnCheckedAt = real;
  const a = earner.update({ sections: eng.nav.sections(eng.distanceM), distanceM: eng.distanceM, ascentM: eng.ascentM, leg: eng.nav.legAt(eng.distanceM), laps: eng.lapsDone });
  if (!a) return;
  rideAccess?.earn(a.total);
  rideGels.value = { earned: rideGels.value.earned + a.total, award: { ...a, at: Date.now() } };
  log(`earned ${fmtCurrency(a.total)}${a.firsts.length ? ` (first time round ${a.firsts.map((f) => f.name).join(', ')})` : ''}`);
}

/** Gels for a personal best: there to spend at once, like the rest. */
function creditGels(n: number): void {
  rideAccess?.earn(n);
  rideGels.value = { earned: rideGels.value.earned + n, award: { firsts: [], ride: 0, total: n, at: Date.now() } };
}

/** Take way i at the coming junction (tapped). */
export function pickWay(i: number): void {
  const eng = ride.value;
  if (eng?.pickWay(i)) log(`picked way ${i + 1} at the junction`);
}

/** Ride on from a shop's door (the bike is held there until then). */
export function leaveShop(): void {
  ride.value?.leaveShop();
}

/** How many of the ride's unlocks have been dealt with. */
let boughtSoFar = 0;

export async function prepareRide(setup: RideSetup): Promise<void> {
  const route = await loadRoute(setup.routeId);
  const free = isFreeRide(route.id);
  if (routeLock(route.id)) throw new Error('this route is still locked');
  const v = exploration.value;
  const world = worldById(route.world);
  const access = v && world ? new RoadAccess(world, v, testSource() != null) : null;
  rideAccess = access;
  earner = v && !v.openAll ? new RideEarner(world, v.done ?? []) : null;
  earnCheckedAt = 0;
  rideGels.value = { earned: 0, award: null };
  const workout = setup.mode === 'workout' && setup.workoutId ? await loadWorkout(setup.workoutId) : undefined;
  const eng = new RideEngine({
    route,
    profile: profile.value,
    feel: feel.value,
    mode: setup.mode,
    ergWatts: setup.ergWatts,
    workout,
    intensityPct: setup.intensityPct,
    hrCapBpm: setup.hrCapBpm,
    racingLine: activeSetup.value.ride.racingLine,
    nav: free ? WorldNav.free(freeStart(world ?? homeWorld(), setup.from ?? 'last', !!setup.turnRound), access) : WorldNav.forRoute(route, access),
  });
  // Ghosts ride routes, not workouts or free rides.
  const g = setup.ghosts;
  if (g && !free && setup.mode !== 'workout' && setup.mode !== 'erg') {
    const offers = g.best || g.last ? await loadGhostOffers(route.id) : [];
    eng.ghosts = offers.filter((o) => (o.kind === 'pr' && g.best) || (o.kind === 'self' && g.last));
    if (g.botW >= 50) eng.ghosts.push(eng.paceBot(g.botW));
  }
  coach = new StandUpCoach(standUpSettings.value);
  standUpPrompt.value = null;
  standUpScore.value = { completed: 0, prompted: 0, streak: 0 };
  resetClock();
  ride.value = eng;
  startRewards(() => ride.value === eng);
  startSegments(() => ride.value === eng);
  boughtSoFar = 0;
  unlockedRoad.value = null;
  finished.value = null;
  throttle.reset();
  startLoop();
  void refreshProfile(); // today's weight, if OwnHub or another device has a newer one
}
let lastRideTick = 0;
/** The same by the device's clock, which fast-forwarding doesn't speed up. */
let lastRealTick = 0;

function startLoop(): void {
  if (loop) clearInterval(loop);
  loop = setInterval(tickRide, 100);
}

/**
 * The end-to-end tests ride the simulator through the real-ride save path. Dev
 * server only: a production build drops this, so the app can't be talked into it.
 */
const SIM_AS_REAL = import.meta.env.DEV && localStorage.getItem('neutron.e2e.simAsReal') === '1';

/** The trainer in use makes this a test ride: the simulator, or a replayed trace. */
function testSource(): TestSource | null {
  const tr = trainer.value?.transport;
  if (tr === 'sim') return SIM_AS_REAL ? null : 'sim';
  return tr === 'replay' ? 'replay' : null;
}

/**
 * New readings have come. In the background a browser may run the loop once a minute, but
 * readings still arrive as they're sent, so they keep the ride going.
 */
export function keepUp(): void {
  if (loop && Date.now() - lastRealTick > 500) tickRide();
}

export function tickRide(): void {
  const eng = ride.value;
  if (!eng) return;
  const real = Date.now();
  const now = rideNow();
  const src = testSource();
  if (src && eng.state !== 'ready') eng.flagTest(src);
  if (warp.value > 1 && !onSimulator.value) setWarp(1); // the simulator went away
  if (warp.value > 1) {
    // Fast-forward: keep the simulator's power fresh on the fast clock, and step in short slices.
    const l = live.value;
    eng.pushTelemetry({ powerW: l.powerW, cadenceRpm: l.cadenceRpm, heartRateBpm: l.heartRateBpm, trainerSpeedKmh: l.speedKmh }, now);
    // Only catch up a short gap (a stalled tab skips rather than replaying minutes in one go).
    if (now > lastRideTick && now - lastRideTick < MAX_CATCH_UP_MS)
      for (let t = lastRideTick + WARP_STEP_MS; t < now; t += WARP_STEP_MS) eng.tick(t);
  }
  const tr = trainer.value;
  eng.hillsReach = tr?.state === 'connected' && !tr.stalled;
  if (warp.value === 1 && eng.state === 'riding' && now - lastRideTick > ASLEEP_MS)
    log(`ride: the app was asleep for ${Math.round((now - lastRideTick) / 1000)} s, so nothing is recorded for that time`);
  eng.tick(now);
  lastRideTick = now;
  lastRealTick = real;
  earnOnRide(eng, real);
  while (eng.nav && boughtSoFar < eng.nav.unlocks.length) roadBought(eng.nav.unlocks[boughtSoFar++]!, !!eng.test);
  const sn = eng.snapshot(now);
  if (warp.value > 1) sn.warp = warp.value;
  snap.value = sn;
  rewardsOnRide(eng, sn, real, earner && !eng.test ? creditGels : null);
  segmentsOnRide(eng, now, real);
  publishLive(sn);
  pollGamepads();
  if (coach) {
    const ahead = gradeAt(eng.route, eng.distanceM + 60, 60, 0);
    const prompt = coach.update(eng.movingMs / 1000, ahead, eng.state === 'riding');
    if (prompt?.n !== standUpPrompt.value?.n || prompt?.remainingS !== standUpPrompt.value?.remainingS)
      standUpPrompt.value = prompt ? { ...prompt } : null;
    if (coach.completed !== standUpScore.value.completed || coach.prompted !== standUpScore.value.prompted)
      standUpScore.value = { completed: coach.completed, prompted: coach.prompted, streak: coach.streak };
    eng.standUp = coach.stats;
  }
  const t = trainer.value;
  if (t && t.state === 'connected' && eng.state !== 'finished') {
    const cmd = eng.command();
    if (throttle.offer(cmd, real)) {
      lastCommand.value = cmd;
      t.send(cmd).catch((e: Error) => log(`trainer: ${e.message}`));
    }
  }
  if ((eng.state === 'riding' || eng.state === 'paused') && real - lastCheckpoint > 10000) {
    lastCheckpoint = real;
    void kv.set('active-ride', whose(eng.checkpoint(now)));
  }
}

/** Marks a ride done signed out. It may be sent, or recovered after a crash, once someone has signed in. */
const whose = (r: RideRecord): RideRecord => (rider ? r : { ...r, signedOut: true });

export function startRide(): void {
  const eng = ride.value;
  if (!eng) return;
  const src = testSource();
  if (src) eng.flagTest(src);
  eng.start(rideNow());
  lastRideTick = rideNow();
  void keepAwake(true);
  log('ride started');
}

/** Pause a ride under way until it's resumed by hand: pedalling won't start it again. */
export function holdRide(): void {
  ride.value?.pause(rideNow());
}

export function togglePause(): void {
  const eng = ride.value;
  if (!eng) return;
  if (eng.state === 'riding') eng.pause(rideNow());
  else if (eng.state === 'paused') eng.resume(rideNow());
}

export function lap(): void {
  ride.value?.lap(rideNow());
}

export function setMode(mode: RideMode): void {
  const eng = ride.value;
  if (eng) eng.mode = mode;
}

export function adjustErg(delta: number): void {
  const eng = ride.value;
  if (eng) eng.ergWatts = Math.max(50, Math.min(1500, eng.ergWatts + delta));
}

export async function finishRide(): Promise<void> {
  const eng = ride.value;
  if (!eng) return;
  const record = whose(eng.finish(rideNow()));
  if (loop) clearInterval(loop);
  loop = null;
  resetClock();
  void keepAwake(false);
  // Leave the trainer flat and easy.
  const t = trainer.value;
  if (t && t.state === 'connected')
    t.send({ kind: 'sim', params: { grade: 0, crr: 0.004, cw: 0.2, windMs: 0 } }).catch(() => {});
  ride.value = null;
  snap.value = null;
  void sendRideTrace(record.id);
  if (record.samples.length < 10 && !record.markers?.length) {
    log('ride too short to save (under 10 s)');
    await kv.del('active-ride');
    return;
  }
  await saveRecord(record); // takes the place of the crash copy
}
