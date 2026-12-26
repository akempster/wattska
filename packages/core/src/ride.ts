/**
 * The ride engine: pure, clock-driven ride state. The client feeds it
 * telemetry from devices and calls tick() ~10 times a second; it returns
 * snapshots for views and commands for the trainer.
 */
import { DEFAULT_FEEL, trainerGrade, type RideMode, type TrainerCommand, type TrainerFeel } from './control.ts';
import { advance, DEFAULT_PHYSICS, type PhysicsParams } from './physics.ts';
import { ghostState, ghostTimeAt, paceBot, type GhostTrack } from './ghost.ts';
import { effectiveCdA, hrZone, physicalRatio, totalMassKg, type RiderProfile } from './profile.ts';
import { clampGear, DEFAULT_GEAR, gearRatio, GEAR_COUNT, shiftedGrade } from './shifting.ts';
import { elevationAt, gradeAt, positionAt, type Route } from './route.ts';
import { clampLane, DEFAULT_LANE, FastLine, fastShare, LANES, nearestLane, racingLine, racingLineAt, steerToward } from './lanes.ts';
import { routePath } from './path.ts';
import { WorldNav, type CourseSection, type TurnRound, type WorldPlace } from './nav.ts';
import { addDifficulty, type DifficultyStep } from './difficulty.ts';
import { GearEstimator } from './gears.ts';
import type { GhostState, RideSnapshot } from './snapshot.ts';
import { CORNER_R, courseRoute } from './world.ts';
import { computeStats, type RideStats } from './stats.ts';
import { guessFtp, stepTarget, workoutAt, workoutDuration, type Workout } from './workout.ts';

export type RideState = 'ready' | 'riding' | 'paused' | 'finished';

export interface Telemetry {
  powerW?: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
  /** Speed reported by the trainer (km/h): informational, and used to work out the real gear. */
  trainerSpeedKmh?: number;
  /** Wheel circumference that speed is based on (m), where the trainer's is known. */
  trainerWheelM?: number;
}

export interface Sample {
  /** Epoch ms. */
  t: number;
  powerW: number | null;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
  speedMs: number;
  distanceM: number;
  altitudeM: number;
  grade: number;
  lat?: number;
  lon?: number;
}

export interface Lap {
  startT: number;
  endT: number;
  startIdx: number;
  endIdx: number;
  trigger: 'manual' | 'distance' | 'step' | 'session_end' | 'position';
}

export interface TimerEvent {
  t: number;
  type: 'start' | 'stop';
}

/** Where a test ride's data came from: the simulator, or a replayed Bluetooth trace. */
export type TestSource = 'sim' | 'replay';

/** A reference point dropped during a test ride, to point at a bug or an oddity. */
export interface RideMarker {
  /** 1, 2, 3… in the order they were dropped. */
  n: number;
  /** Ride clock (epoch ms; runs fast when the simulator is fast-forwarded). */
  t: number;
  movingS: number;
  distanceM: number;
  /** The road being ridden then (in a world it changes at junctions). */
  road: string;
  grade: number;
  speedMs: number;
  powerW: number | null;
  lat?: number;
  lon?: number;
  /** What the screen was showing (view, 3D quality, frame rate), filled in by the app. */
  view?: string;
  /** The rider's note, added during or after the ride. */
  note?: string;
}

export interface RideRecord {
  id: string;
  startedAt: number;
  endedAt: number;
  routeId: string;
  routeName: string;
  geo: boolean;
  samples: Sample[];
  laps: Lap[];
  events: TimerEvent[];
  stats: RideStats;
  /** `hrCapped`: the heart-rate cap lowered its targets at some point. */
  workout?: { id: string; name: string; completed: boolean; ftpW: number; hrCapped?: boolean };
  standUp?: { prompted: number; completed: number };
  /** In a connected world: the stretches that followed a course (docs/world.md). */
  sections?: CourseSection[];
  /** How steep the hills felt along the ride (difficulty.ts). */
  difficulty?: DifficultyStep[];
  /** On a free ride: where it stopped, so the next one can carry on from there. */
  place?: WorldPlace;
  /** Nobody was signed in on this device, whoever is by the time it's sent (docs/logins.md). */
  signedOut?: true;
  /** A test ride (simulator or replay): kept apart from real rides, never in stats or career. */
  test?: TestSource;
  /** Markers dropped during a test ride. */
  markers?: RideMarker[];
}

export interface RideOptions {
  route: Route;
  profile: RiderProfile;
  feel?: TrainerFeel;
  mode?: RideMode;
  ergWatts?: number;
  resistancePct?: number;
  /** Auto-lap every N metres (0 = off). */
  autoLapM?: number;
  /** Telemetry older than this is ignored (ms). */
  staleMs?: number;
  id?: string;
  workout?: Workout;
  /** Workout intensity, % of prescribed targets. */
  intensityPct?: number;
  /** Lower ERG targets while heart rate is above this. */
  hrCapBpm?: number;
  /** Starting virtual gear (1-based), when the profile uses virtual shifting. */
  gear?: number;
  /** Past rides or pace bots riding alongside. */
  ghosts?: GhostTrack[];
  /** Follow the racing line instead of holding a lane. */
  racingLine?: boolean;
  /** Junction navigation for a course in a connected world; found from the route when left out. */
  nav?: WorldNav | null;
  /** A test ride: markers can be dropped, and the record is kept apart from real rides. */
  test?: TestSource;
}

const STALE_MS = 3000;
/** After a workout the hills come back over this long (s), rather than all at once under tired legs. */
const HILLS_BACK_S = 30;
const AUTOPAUSE_MS = 3000;
/** Not ticked for longer than this (ms), the app was asleep: what the rider did meanwhile isn't known, so nothing is recorded for it. */
export const ASLEEP_MS = 3000;

/** How hard the bike brakes for a shop's door (m/s²), and the crawl it keeps up for the last metre. */
const DOOR_BRAKE_MS2 = 1.6;
const DOOR_CREEP_MS = 0.6;

const gearsFor = (p: RiderProfile): GearEstimator | null => (p.shifting === 'real' ? new GearEstimator(p.chainrings, p.cassette) : null);

export class RideEngine {
  /** The road being ridden. In a connected world it grows and changes as you choose ways at junctions. */
  route: Route;
  /** The route chosen at the start (the course, in a world): what the ride is filed under. */
  readonly routeId: string;
  readonly routeName: string;
  readonly nav: WorldNav | null;
  profile: RiderProfile;
  feel: TrainerFeel;
  mode: RideMode;
  ergWatts: number;
  resistancePct: number;
  autoLapM: number;
  readonly id: string;

  state: RideState = 'ready';
  autoPaused = false;
  distanceM = 0;
  speedMs = 0;
  movingMs = 0;
  startedAt = 0;

  private phys: PhysicsParams;
  private tel: Telemetry = {};
  private telAt = { power: -Infinity, cadence: -Infinity, hr: -Infinity };
  /** Works out the bike's own gear; null with virtual shifting. */
  private gears: GearEstimator | null = null;
  /** Whether a trainer is there and taking commands, so the hills are felt. Set by whoever sends them. */
  hillsReach = false;
  private difficulty: DifficultyStep[] = [];
  private lastTick = 0;
  private nextSampleAt = 0;
  private lowSince: number | null = null;
  private samples: Sample[] = [];
  private climbedM = 0;
  /** Stopped at a shop's door (its ride distance), and the door last left: the bike stays put until leaveShop(). */
  private atDoor: number | null = null;
  private leftDoor: number | null = null;
  private laps: Lap[] = [];
  private lapStart = { t: 0, idx: 0, d: 0 };
  private events: TimerEvent[] = [];
  private staleMs: number;
  private manualPause = false;

  readonly workout: Workout | null;
  intensityPct: number;
  hrCapBpm: number | null;
  /** Multiplier applied by the heart-rate cap (1 = no reduction). */
  private capFactor = 1;
  private hrCapped = false;
  private lastStepIdx = -1;
  private skipOffsetS = 0;
  standUp = { prompted: 0, completed: 0 };
  /** Current virtual gear (1-based). Only used when the profile's shifting is 'virtual'. */
  gear: number;
  ghosts: GhostTrack[];
  /** Lane (index into LANES) when steering by hand. */
  lane = DEFAULT_LANE;
  /** Following the racing line on its own. */
  racingLine: boolean;
  /** Where across the road the rider is now (m from the centre line, + = right). */
  lateralM = LANES[DEFAULT_LANE]!;
  private line: Float32Array | null = null;
  private fast: FastLine | null = null;
  /** Set for a test ride (simulator or replay). Once set it stays: see flagTest(). */
  private testSource: TestSource | null;
  /** Markers dropped so far (test rides only). */
  readonly markers: RideMarker[] = [];
  /** Laps of the course: when each crossing of the start/finish line happened (moving ms). */
  private lineCrossings: number[] = [];
  private ghostAnchor: { sectionFromM: number; courseFromM: number; movingS: number } | null = null;

  constructor(opts: RideOptions) {
    this.routeId = opts.route.id;
    this.routeName = opts.route.name;
    this.nav = opts.nav === undefined ? WorldNav.forRoute(opts.route) : opts.nav;
    this.route = this.nav ? this.nav.route() : opts.route;
    this.profile = opts.profile;
    this.gears = gearsFor(opts.profile);
    this.feel = opts.feel ?? { ...DEFAULT_FEEL };
    this.mode = opts.mode ?? 'sim';
    this.ergWatts = opts.ergWatts ?? 150;
    this.resistancePct = opts.resistancePct ?? 20;
    this.autoLapM = opts.autoLapM ?? 0;
    this.staleMs = opts.staleMs ?? STALE_MS;
    this.id = opts.id ?? `ride-${Date.now().toString(36)}`;
    this.phys = this.physicsFor(opts.profile);
    this.workout = opts.workout ?? null;
    this.intensityPct = opts.intensityPct ?? 100;
    this.hrCapBpm = opts.hrCapBpm ?? null;
    if (this.workout && !opts.mode) this.mode = 'workout';
    this.gear = clampGear(opts.gear ?? DEFAULT_GEAR);
    this.ghosts = opts.ghosts ?? [];
    this.racingLine = opts.racingLine ?? false;
    if (this.racingLine) this.ensureLine();
    this.testSource = opts.test ?? null;
  }

  get test(): TestSource | null {
    return this.testSource;
  }

  /**
   * Make this a test ride: it was ridden, at least in part, on the simulator or a
   * replay. One-way, so a ride that touched the simulator can't be filed as real.
   */
  flagTest(source: TestSource): void {
    this.testSource ??= source;
  }

  /**
   * Jump to a distance along the road (test rides only). Speed and timers carry on
   * from there; the recorded samples simply show the jump.
   */
  seek(distanceM: number): boolean {
    if (!this.testSource || this.state === 'ready' || this.state === 'finished') return false;
    let d = Math.max(0, distanceM);
    if (this.nav) {
      if (this.nav.update(d)) this.rerouted();
    } else if (!this.route.loop) d = Math.min(d, this.route.lengthM);
    this.distanceM = d;
    this.lapStart = { ...this.lapStart, d: Math.min(this.lapStart.d, d) };
    return true;
  }

  /**
   * Drop a marker here (test rides only, once started). Returns it, or null when
   * there's no test ride under way.
   */
  mark(now: number, view?: string): RideMarker | null {
    if (!this.testSource || this.state === 'ready' || this.state === 'finished') return null;
    const pos = positionAt(this.route, this.distanceM);
    const m: RideMarker = {
      n: this.markers.length + 1,
      t: now,
      movingS: Math.round(this.movingMs / 1000),
      distanceM: Math.round(this.distanceM),
      road: this.route.name,
      grade: gradeAt(this.route, this.distanceM),
      speedMs: this.speedMs,
      powerW: this.current(now).powerW,
      ...(pos ?? {}),
      ...(view ? { view } : {}),
    };
    this.markers.push(m);
    return m;
  }

  /** Worked out once per ride, when first wanted (tens of ms on a long route). */
  private ensureLine(): Float32Array {
    if (!this.line) {
      const path = routePath(this.route);
      this.line = racingLine(this.route, path);
      this.fast = new FastLine(this.route, path);
    }
    return this.line;
  }

  /**
   * Left/Right: near a junction they pick the way on; elsewhere they move a
   * lane. Returns true if something changed.
   */
  steer(dir: -1 | 1): boolean {
    if (this.nav && this.state !== 'finished' && this.nav.junction(this.distanceM)) {
      const changed = this.nav.choose(this.distanceM, dir);
      if (changed) this.rerouted();
      return changed;
    }
    return this.changeLane(dir);
  }

  /** Take way `i` at the coming junction (tapped on screen). Returns true if it changed. */
  pickWay(i: number): boolean {
    if (!this.nav || this.state === 'finished' || !this.nav.pick(this.distanceM, i)) return false;
    this.rerouted();
    return true;
  }

  /** Held at a shop's door. */
  get atShopDoor(): boolean {
    return this.atDoor != null;
  }

  /** Ride on from a shop's door: the bike is free to go, already facing back up the lane. */
  leaveShop(): void {
    const door = this.nav?.doorAhead(this.distanceM) ?? null;
    if (door != null) this.leftDoor = door;
    if (this.atDoor != null) {
      this.nav!.turnAtDoor(this.distanceM);
      this.rerouted();
    }
    this.atDoor = null;
  }

  /** Laps finished so far. */
  get lapsDone(): number {
    return this.laps.length;
  }

  /** Metres climbed, as the saved ride will count them (from the samples' heights). */
  get ascentM(): number {
    return this.climbedM;
  }

  /** Stopped on a world's road: could the rider turn round here? Null when moving, or where there's no turning. */
  get turnRoundState(): TurnRound | null {
    if (!this.nav || (this.state !== 'paused' && !(this.state === 'riding' && this.speedMs < 0.5))) return null;
    return this.nav.canTurn(this.distanceM);
  }

  /** Turn round where the rider has stopped. Distance keeps counting up, back along the same road. */
  turnRound(): boolean {
    if (this.turnRoundState !== 'ok') return false;
    this.nav!.turnRound(this.distanceM);
    this.speedMs = 0; // paused at speed: set off again from a standstill
    this.rerouted();
    return true;
  }

  /** The ride road changed: pick it up. */
  private rerouted(): void {
    this.route = this.nav!.route();
    this.line = null;
    if (this.racingLine) this.ensureLine();
  }

  /** Move one lane left (-1) or right (+1). Takes over from the racing line. Returns true if the lane changed. */
  changeLane(dir: -1 | 1): boolean {
    if (this.racingLine) {
      this.racingLine = false;
      this.lane = nearestLane(this.lateralM);
    }
    const l = clampLane(this.lane + dir);
    if (l === this.lane) return false;
    this.lane = l;
    return true;
  }

  setRacingLine(on: boolean): void {
    if (!on && this.racingLine) this.lane = nearestLane(this.lateralM);
    if (on) this.ensureLine();
    this.racingLine = on;
  }

  /** Where the rider is heading across the road. */
  private lateralTarget(): number {
    if (this.racingLine) {
      // The shortest way at climbing speed; the faster you go, the more it swings out, in and out again.
      const slow = racingLineAt(this.route, this.ensureLine(), this.distanceM);
      const share = fastShare(this.speedMs);
      return share ? slow + (this.fast!.at(this.distanceM) - slow) * share : slow;
    }
    return this.junctionLine() ?? LANES[this.lane]!;
  }

  /**
   * Through a junction turn, the line a rider takes: out wide on the way in, the
   * inside edge at the apex, out wide again on the way out, then back to the lane.
   * (The racing line does this on its own, from the road's shape.)
   */
  private junctionLine(): number | null {
    const t = this.nav?.turnNear(this.distanceM, 200);
    if (!t || Math.abs(t.turn) < 0.35) return null;
    const inside = t.turn < 0 ? LANES[0]! : LANES[LANES.length - 1]!;
    const outside = t.turn < 0 ? LANES[LANES.length - 1]! : LANES[0]!;
    // Road the rounded corner takes up on each side (see CORNER_R in world.ts).
    const cut = Math.min(80, CORNER_R * Math.tan(Math.abs(t.turn) / 2));
    const rel = this.distanceM - t.atD;
    if (rel < -cut - 120) return null;
    if (rel < -cut - 5) return outside;
    if (rel < cut * 0.3) return inside;
    if (rel < cut + 40) return outside;
    return null;
  }

  get virtualShifting(): boolean {
    return this.profile.shifting === 'virtual';
  }

  /** Shift by n gears (positive = harder). Returns true if the gear changed. */
  shift(n: number): boolean {
    const g = clampGear(this.gear + n);
    if (g === this.gear) return false;
    this.gear = g;
    return true;
  }

  get ftpW(): number {
    return this.profile.ftpW ?? guessFtp(this.profile.riderMassKg);
  }

  /** Seconds into the workout (moving time plus skipped steps). */
  get workoutTimeS(): number {
    return this.movingMs / 1000 + this.skipOffsetS;
  }

  /** Jump to the start of the next workout step. */
  skipStep(): void {
    if (!this.workout) return;
    const pos = workoutAt(this.workout, this.workoutTimeS);
    if (!pos.done) this.skipOffsetS += pos.stepRemainingS + 0.001;
  }

  /** Current workout target in watts after intensity and HR cap; null if none. */
  workoutTarget(): number | null {
    if (!this.workout) return null;
    const pos = workoutAt(this.workout, this.workoutTimeS);
    if (pos.done || !pos.step) return null;
    const t = stepTarget(pos.step, pos.stepElapsedS, this.ftpW);
    return t == null ? null : Math.round(t * (this.intensityPct / 100) * this.capFactor);
  }

  /** A steady-power bot on this route with the rider's own physics. */
  paceBot(powerW: number): GhostTrack {
    // In a world the bot rides the course, lap after lap, whatever way you go.
    const r = this.nav?.course ? courseRoute(this.nav.world, this.nav.course) : this.route;
    const maxM = r.loop ? Math.max(r.lengthM, 100_000) : r.lengthM;
    return paceBot(r, powerW, this.phys, maxM);
  }

  /**
   * Ghosts ride the starting course. In a world they show only while you're
   * on it; rejoining part way round, each ghost starts level with you on
   * its own time from that point.
   */
  private ghostStates(): GhostState[] {
    const movingS = this.movingMs / 1000;
    if (!this.nav) return this.ghosts.map((g) => ghostState(g, movingS, this.distanceM, this.speedMs));
    const on = this.nav.courseDistance(this.distanceM);
    if (!on) {
      this.ghostAnchor = null;
      return [];
    }
    if (!this.ghostAnchor || this.ghostAnchor.sectionFromM !== on.sectionFromM) {
      const courseFrom = on.courseD - (this.distanceM - on.sectionFromM);
      this.ghostAnchor = { sectionFromM: on.sectionFromM, courseFromM: courseFrom, movingS: movingS - (this.distanceM - on.sectionFromM) / Math.max(1, this.speedMs) };
      if (on.sectionFromM === 0) this.ghostAnchor.movingS = 0;
    }
    const a = this.ghostAnchor;
    return this.ghosts.map((g) => {
      const t0 = a.courseFromM > 0 ? (ghostTimeAt(g, a.courseFromM) ?? 0) : 0;
      const gs = ghostState(g, t0 + movingS - a.movingS, on.courseD, this.speedMs);
      return { ...gs, distanceM: gs.distanceM - on.courseD + this.distanceM };
    });
  }

  private physicsFor(p: RiderProfile): PhysicsParams {
    return { ...DEFAULT_PHYSICS, massKg: totalMassKg(p), cdaM2: effectiveCdA(p), crr: p.crr };
  }

  setProfile(p: RiderProfile): void {
    const was = this.profile;
    if (p.shifting !== was.shifting || String(p.chainrings) !== String(was.chainrings) || String(p.cassette) !== String(was.cassette)) this.gears = gearsFor(p);
    this.profile = p;
    this.phys = this.physicsFor(p);
  }

  /** Merge new telemetry; fields not given keep their last value. */
  pushTelemetry(t: Telemetry, nowMs: number): void {
    if (t.powerW != null) {
      this.tel.powerW = t.powerW;
      this.telAt.power = nowMs;
    }
    if (t.cadenceRpm != null) {
      this.tel.cadenceRpm = t.cadenceRpm;
      this.telAt.cadence = nowMs;
    }
    if (t.heartRateBpm != null) {
      this.tel.heartRateBpm = t.heartRateBpm;
      this.telAt.hr = nowMs;
    }
    if (t.trainerWheelM != null) this.tel.trainerWheelM = t.trainerWheelM;
    if (t.trainerSpeedKmh != null) {
      this.tel.trainerSpeedKmh = t.trainerSpeedKmh;
      this.gears?.push({ ...this.current(nowMs), speedKmh: t.trainerSpeedKmh }, this.tel.trainerWheelM ?? this.profile.wheelCircumferenceM, nowMs);
    }
  }

  private fresh(kind: 'power' | 'cadence' | 'hr', now: number): boolean {
    return now - this.telAt[kind] <= this.staleMs;
  }

  current(now: number): { powerW: number | null; cadenceRpm: number | null; heartRateBpm: number | null } {
    return {
      powerW: this.fresh('power', now) ? (this.tel.powerW ?? null) : null,
      cadenceRpm: this.fresh('cadence', now) ? (this.tel.cadenceRpm ?? null) : null,
      heartRateBpm: this.fresh('hr', now) ? (this.tel.heartRateBpm ?? null) : null,
    };
  }

  start(now: number): void {
    if (this.state !== 'ready') return;
    this.state = 'riding';
    this.startedAt = now;
    this.lastTick = now;
    this.nextSampleAt = now;
    this.lapStart = { t: now, idx: 0, d: 0 };
    this.events.push({ t: now, type: 'start' });
  }

  /** Pause until resume(). One that had paused itself is held too: pedalling no longer starts it again. */
  pause(now: number): void {
    if (this.state !== 'riding' && this.state !== 'paused') return;
    this.manualPause = true;
    if (this.state === 'riding') this.toPaused(now);
  }

  resume(now: number): void {
    if (this.state !== 'paused') return;
    this.manualPause = false;
    this.autoPaused = false;
    this.toRiding(now);
  }

  private toPaused(now: number): void {
    this.state = 'paused';
    this.events.push({ t: now, type: 'stop' });
  }

  private toRiding(now: number): void {
    this.state = 'riding';
    this.lastTick = now;
    this.nextSampleAt = Math.max(this.nextSampleAt, now);
    this.events.push({ t: now, type: 'start' });
  }

  lap(now: number, trigger: Lap['trigger'] = 'manual'): void {
    if (this.state === 'ready' || this.state === 'finished') return;
    const endIdx = this.samples.length;
    if (endIdx > this.lapStart.idx) {
      this.laps.push({ startT: this.lapStart.t, endT: now, startIdx: this.lapStart.idx, endIdx, trigger });
    }
    this.lapStart = { t: now, idx: endIdx, d: this.distanceM };
  }

  /** Advance the simulation. Call at ~10 Hz. */
  tick(now: number): void {
    if (this.state === 'ready' || this.state === 'finished') {
      this.lastTick = now;
      return;
    }
    if (this.state === 'riding') {
      if (now - this.lastTick > ASLEEP_MS) {
        // As if paused meanwhile: no distance, no time and no made-up power.
        this.events.push({ t: this.lastTick, type: 'stop' }, { t: now, type: 'start' });
        this.lastTick = now;
        this.nextSampleAt = Math.max(this.nextSampleAt, now);
        this.lowSince = null;
      }
      // A short hiccup is ridden through a second at a time, so distance and time keep up.
      while (now - this.lastTick > 1000 && this.state === 'riding') this.step(this.lastTick + 1000);
    }
    this.step(now);
  }

  private step(now: number): void {
    const dt = Math.max(0, (now - this.lastTick) / 1000);
    this.lastTick = now;
    const { powerW } = this.current(now);
    const p = powerW ?? 0;

    if (this.state === 'paused') {
      // Auto-resume when the rider pedals again; manual pause needs resume().
      if (this.autoPaused && !this.manualPause && p >= 20) {
        this.autoPaused = false;
        this.lowSince = null;
        this.toRiding(now);
      }
      return;
    }

    const grade = gradeAt(this.route, this.distanceM);
    this.speedMs = advance(this.speedMs, p, grade, dt, this.phys);
    const fromD = this.distanceM;
    // Down a shop's lane the bike brakes by itself and stops at the door, until the rider leaves.
    const door = this.nav?.doorAhead(this.distanceM) ?? null;
    this.atDoor = null;
    if (door != null && door !== this.leftDoor) {
      const left = Math.max(0, door - this.distanceM);
      this.speedMs = Math.min(this.speedMs, Math.max(DOOR_CREEP_MS, Math.sqrt(2 * DOOR_BRAKE_MS2 * left)));
      if (this.distanceM + this.speedMs * dt >= door) {
        // There: stop at the door.
        this.distanceM = door;
        this.speedMs = 0;
        this.atDoor = door;
      }
    }
    this.distanceM += this.speedMs * dt;
    if (this.nav?.update(this.distanceM)) this.rerouted();
    if (!this.route.loop && this.distanceM >= this.route.lengthM) {
      this.distanceM = this.route.lengthM;
    }
    if (this.atDoor == null) this.movingMs += dt * 1000;
    if (this.crossedLine(fromD, this.distanceM)) {
      this.lineCrossings.push(this.movingMs);
      // A lap at the line, unless distance auto-laps are on (they'd clash).
      if (this.autoLapM <= 0) this.lap(now, 'position');
    }
    this.lateralM = steerToward(this.lateralM, this.lateralTarget(), this.speedMs, dt, this.racingLine);

    // Auto-pause: no power and nearly stopped for a few seconds.
    if (p < 5 && this.speedMs < 0.6) {
      this.lowSince ??= now;
      if (now - this.lowSince >= AUTOPAUSE_MS) {
        this.autoPaused = true;
        this.speedMs = 0;
        this.toPaused(now);
        return;
      }
    } else {
      this.lowSince = null;
    }

    if (this.autoLapM > 0 && this.distanceM - this.lapStart.d >= this.autoLapM) this.lap(now, 'distance');

    if (this.workout) {
      const pos = workoutAt(this.workout, this.workoutTimeS);
      if (pos.index !== this.lastStepIdx) {
        if (this.lastStepIdx >= 0) this.lap(now, 'step');
        this.lastStepIdx = pos.index;
      }
      // Heart-rate cap: ease the target off while HR is over the cap.
      const hr = this.current(now).heartRateBpm;
      if (this.hrCapBpm && hr != null) {
        if (hr > this.hrCapBpm) {
          this.capFactor = Math.max(0.5, this.capFactor - 0.02 * dt);
          this.hrCapped = true;
        } else if (hr < this.hrCapBpm - 3) this.capFactor = Math.min(1, this.capFactor + 0.01 * dt);
      }
    }

    while (now >= this.nextSampleAt) {
      this.record(this.nextSampleAt, now);
      this.nextSampleAt += 1000;
    }
  }

  private record(t: number, now: number): void {
    addDifficulty(this.difficulty, this.distanceM, this.hillShare() === 1 && this.hillsReach ? this.feel.difficultyPct : null);
    const c = this.current(now);
    const pos = positionAt(this.route, this.distanceM);
    const alt = elevationAt(this.route, this.distanceM);
    const prev = this.samples.at(-1);
    if (prev && alt > prev.altitudeM) this.climbedM += alt - prev.altitudeM;
    this.samples.push({
      t,
      powerW: c.powerW,
      cadenceRpm: c.cadenceRpm,
      heartRateBpm: c.heartRateBpm,
      speedMs: this.speedMs,
      distanceM: this.distanceM,
      altitudeM: alt,
      grade: gradeAt(this.route, this.distanceM),
      ...(pos ?? {}),
    });
  }

  /** Start/finish lines on this ride's road: a world course's, or a plain loop's at 0 (as distances on the first lap). */
  private lapLines(): number[] {
    if (this.route.lapLinesM) return this.route.lapLinesM;
    return this.route.loop ? [0] : [];
  }

  /** On a loop, how far apart its lines are: there is one at each end of a road ridden out and back. */
  private get lineEveryM(): number {
    return this.route.turnsBackAtM ?? this.route.lengthM;
  }

  /** Riding from a to b went over a start/finish line (not the start itself). */
  private crossedLine(a: number, b: number): boolean {
    if (b <= a) return false;
    if (this.route.lapLinesM) return this.route.lapLinesM.some((l) => l > 0 && a < l && l <= b);
    if (!this.route.loop) return false;
    const len = this.lineEveryM;
    return Math.floor(b / len) > Math.floor(a / len);
  }

  /** The next start/finish line ahead, the lap of the course under way, and the last lap's time. */
  private finishStatus(): RideSnapshot['finish'] {
    const lines = this.lapLines();
    if (!lines.length) return null;
    const d = this.distanceM;
    let toM: number | null;
    if (this.route.lapLinesM) {
      const ahead = lines.filter((l) => l > d);
      toM = ahead.length ? Math.min(...ahead) - d : null;
    } else {
      const len = this.lineEveryM;
      toM = (Math.floor(d / len) + 1) * len - d;
    }
    const n = this.lineCrossings.length;
    const last = n ? this.lineCrossings[n - 1]! : null;
    return {
      toM,
      lap: n + 1,
      lastLapS: last == null ? null : Math.round((last - (n > 1 ? this.lineCrossings[n - 2]! : 0)) / 1000),
      sinceLineS: last == null ? null : Math.round((this.movingMs - last) / 1000),
      ...(this.route.turnsBackAtM != null ? { next: Math.floor(d / this.lineEveryM) % 2 ? ('start' as const) : ('end' as const) } : {}),
    };
  }

  /** What the trainer should be doing right now. */
  command(): TrainerCommand {
    switch (this.mode) {
      case 'erg':
        return { kind: 'erg', watts: Math.round(this.ergWatts) };
      case 'resistance':
        return { kind: 'resistance', pct: this.resistancePct };
      case 'workout': {
        const w = this.workoutTarget();
        if (w != null) return { kind: 'erg', watts: w };
        // Free-ride step (an FTP test): a flat road, so descents on the route behind it never
        // take the resistance away mid-effort. Gears still work. After the workout, the road itself.
        return this.simCommand(this.hillShare());
      }
      case 'sim':
        return this.simCommand();
    }
  }

  /** How much of the road's slope the trainer simulates: 0 during a workout, back to 1 once it's over. */
  private hillShare(): number {
    if (this.mode === 'sim') return 1;
    if (this.mode !== 'workout' || !this.workout) return 0;
    return Math.min(1, Math.max(0, (this.workoutTimeS - workoutDuration(this.workout)) / HILLS_BACK_S));
  }

  private simCommand(share = 1): TrainerCommand {
    const road = share * (this.state === 'ready' ? gradeAt(this.route, 0) : gradeAt(this.route, this.distanceM));
    let grade = trainerGrade(road, this.feel);
    if (this.virtualShifting) {
      grade = shiftedGrade({
        grade,
        speedMs: this.speedMs,
        virtualRatio: gearRatio(this.gear),
        physicalRatio: physicalRatio(this.profile),
        phys: this.phys,
      });
      grade = Math.min(this.feel.maxGrade, Math.max(this.feel.minGrade, grade));
    }
    return {
      kind: 'sim',
      params: {
        grade,
        crr: this.phys.crr,
        cw: 0.5 * this.phys.rho * this.phys.cdaM2,
        windMs: 0,
      },
    };
  }

  private workoutStatus(): RideSnapshot['workout'] {
    if (!this.workout) return null;
    const w = this.workout;
    const t = this.workoutTimeS;
    const pos = workoutAt(w, t);
    const next = pos.done ? null : w.steps[pos.index + 1] ?? null;
    const scale = (this.intensityPct / 100) * this.capFactor;
    const nextTarget = next ? stepTarget(next, 0, this.ftpW) : null;
    return {
      id: w.id,
      name: w.name,
      index: pos.index,
      count: w.steps.length,
      label: pos.step?.label ?? null,
      kind: pos.step?.kind ?? null,
      stepElapsedS: pos.stepElapsedS,
      stepRemainingS: pos.stepRemainingS,
      elapsedS: Math.min(t, workoutDuration(w)),
      totalS: workoutDuration(w),
      targetW: this.workoutTarget(),
      nextTargetW: nextTarget == null ? null : Math.round(nextTarget * scale),
      cadenceRpm: pos.step?.cadenceRpm ?? null,
      intensityPct: this.intensityPct,
      hrCapped: this.capFactor < 0.999,
      ftpW: this.ftpW,
      done: pos.done,
    };
  }

  snapshot(now: number): RideSnapshot {
    const c = this.current(now);
    const recent = this.samples.slice(-3);
    const p3 = recent.filter((s) => s.powerW != null);
    return {
      v: 1,
      t: now,
      rideId: this.id,
      state: this.state,
      autoPaused: this.autoPaused,
      mode: this.mode,
      ergWatts: this.ergWatts,
      difficultyPct: this.feel.difficultyPct,
      gear: this.virtualShifting ? { n: this.gear, of: GEAR_COUNT, ratio: gearRatio(this.gear) } : null,
      ...(this.gears && this.tel.trainerSpeedKmh != null ? { realGear: this.gears.current(now) } : {}),
      routeId: this.routeId,
      distanceM: this.distanceM,
      routeLengthM: this.route.lengthM,
      lapDistanceM: this.distanceM - this.lapStart.d,
      lapCount: this.laps.length + 1,
      elapsedMs: this.state === 'ready' ? 0 : now - this.startedAt,
      movingMs: this.movingMs,
      speedMs: this.speedMs,
      altitudeM: elevationAt(this.route, this.distanceM),
      grade: gradeAt(this.route, this.distanceM),
      powerW: c.powerW,
      power3sW: p3.length ? Math.round(p3.reduce((a, s) => a + s.powerW!, 0) / p3.length) : c.powerW,
      cadenceRpm: c.cadenceRpm,
      heartRateBpm: c.heartRateBpm,
      hrZone: hrZone(c.heartRateBpm, this.profile.maxHrBpm),
      trainerSpeedKmh: this.tel.trainerSpeedKmh ?? null,
      position: positionAt(this.route, this.distanceM),
      lateralM: Math.round(this.lateralM * 100) / 100,
      racingLine: this.racingLine,
      ghosts: this.ghostStates(),
      nav: this.nav ? this.nav.snapshot(this.distanceM) : null,
      workout: this.workoutStatus(),
      ...(this.testSource ? { test: this.testSource, markers: this.markers.length } : {}),
      finish: this.finishStatus(),
      ...(this.turnRoundState ? { turnRound: this.turnRoundState } : {}),
    };
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  /** Samples recorded since index i (for incremental persistence). */
  samplesSince(i: number): Sample[] {
    return this.samples.slice(i);
  }

  /**
   * A record of the ride so far without finishing it, for crash recovery.
   * Persist it periodically; if the app dies, encode it with encodeFit().
   */
  checkpoint(now: number): RideRecord {
    const laps = this.laps.slice();
    const endIdx = this.samples.length;
    if (endIdx > this.lapStart.idx)
      laps.push({ startT: this.lapStart.t, endT: now, startIdx: this.lapStart.idx, endIdx, trigger: 'session_end' });
    const events = this.events.slice();
    if (this.state === 'riding') events.push({ t: now, type: 'stop' });
    return {
      id: this.id,
      startedAt: this.startedAt,
      endedAt: now,
      routeId: this.routeId,
      routeName: this.routeName,
      geo: this.route.geo,
      samples: this.samples.slice(),
      laps,
      events,
      stats: computeStats(this.samples, this.startedAt, now),
      ...this.extras(now),
    };
  }

  /** The trainer difficulty along the ride so far. */
  get difficultySoFar(): readonly DifficultyStep[] {
    return this.difficulty;
  }

  private extras(now: number): Pick<RideRecord, 'workout' | 'standUp' | 'sections' | 'difficulty' | 'place' | 'test' | 'markers'> {
    const place = this.nav && !this.nav.course ? this.nav.placeAt(this.distanceM, now, this.id) : null;
    return {
      ...(place ? { place } : {}),
      ...(this.testSource ? { test: this.testSource, markers: this.markers.map((m) => ({ ...m })) } : {}),
      sections: this.nav
        ? this.nav.sections(this.distanceM).map((s) => ({
            ...s,
            // One sample a second while moving: count them.
            movingS: this.samples.filter((x) => x.distanceM >= s.fromM && x.distanceM < s.toM).length,
          }))
        : undefined,
      difficulty: this.difficulty.map((s) => ({ ...s })),
      workout: this.workout
        ? { id: this.workout.id, name: this.workout.name, completed: workoutAt(this.workout, this.workoutTimeS).done, ftpW: this.ftpW, ...(this.hrCapped ? { hrCapped: true } : {}) }
        : undefined,
      standUp: this.standUp.prompted ? { ...this.standUp } : undefined,
    };
  }

  finish(now: number): RideRecord {
    if (this.state === 'riding') this.events.push({ t: now, type: 'stop' });
    if (this.state !== 'ready' && this.state !== 'finished') {
      const endIdx = this.samples.length;
      if (endIdx > this.lapStart.idx)
        this.laps.push({ startT: this.lapStart.t, endT: now, startIdx: this.lapStart.idx, endIdx, trigger: 'session_end' });
    }
    this.state = 'finished';
    return {
      id: this.id,
      startedAt: this.startedAt,
      endedAt: now,
      routeId: this.routeId,
      routeName: this.routeName,
      geo: this.route.geo,
      samples: this.samples,
      laps: this.laps,
      events: this.events,
      stats: computeStats(this.samples, this.startedAt, now),
      ...this.extras(now),
    };
  }
}

/** A test ride in the list: enough to find it and read its markers. */
export interface TestRideSummary {
  id: string;
  test: TestSource;
  startedAt: number;
  routeName: string;
  distanceM: number;
  movingS: number;
  markers: RideMarker[];
  /** App version that recorded it. */
  app?: string;
}

export function summariseTestRide(r: RideRecord, app?: string): TestRideSummary {
  return {
    id: r.id,
    test: r.test ?? 'sim',
    startedAt: r.startedAt,
    routeName: r.routeName,
    distanceM: Math.round(r.stats.distanceM),
    movingS: Math.round(r.stats.movingS),
    markers: r.markers ?? [],
    ...(app ? { app } : {}),
  };
}
