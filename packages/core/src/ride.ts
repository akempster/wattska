/**
 * The ride engine: pure, clock-driven ride state. The client feeds it
 * telemetry from devices and calls tick() ~10 times a second; it returns
 * snapshots for views and commands for the trainer.
 */
import { DEFAULT_FEEL, trainerGrade, type RideMode, type TrainerCommand, type TrainerFeel } from './control.ts';
import { advance, DEFAULT_PHYSICS, type PhysicsParams } from './physics.ts';
import { ghostState, paceBot, type GhostTrack } from './ghost.ts';
import { effectiveCdA, physicalRatio, totalMassKg, type RiderProfile } from './profile.ts';
import { clampGear, DEFAULT_GEAR, gearRatio, GEAR_COUNT, shiftedGrade } from './shifting.ts';
import { elevationAt, gradeAt, positionAt, type Route } from './route.ts';
import { clampLane, DEFAULT_LANE, LANES, nearestLane, racingLine, racingLineAt, steerToward } from './lanes.ts';
import { routePath } from './path.ts';
import type { RideSnapshot } from './snapshot.ts';
import { computeStats, type RideStats } from './stats.ts';
import { guessFtp, stepTarget, workoutAt, workoutDuration, type Workout } from './workout.ts';

export type RideState = 'ready' | 'riding' | 'paused' | 'finished';

export interface Telemetry {
  powerW?: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
  /** Speed reported by the trainer (km/h); informational only. */
  trainerSpeedKmh?: number;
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
  trigger: 'manual' | 'distance' | 'step' | 'session_end';
}

export interface TimerEvent {
  t: number;
  type: 'start' | 'stop';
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
  workout?: { id: string; name: string; completed: boolean; ftpW: number };
  standUp?: { prompted: number; completed: number };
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
}

const STALE_MS = 3000;
const AUTOPAUSE_MS = 3000;

export class RideEngine {
  readonly route: Route;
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
  private lastTick = 0;
  private nextSampleAt = 0;
  private lowSince: number | null = null;
  private samples: Sample[] = [];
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

  constructor(opts: RideOptions) {
    this.route = opts.route;
    this.profile = opts.profile;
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
  }

  /** Worked out once per ride, when first wanted (tens of ms on a long route). */
  private ensureLine(): Float32Array {
    return (this.line ??= racingLine(this.route, routePath(this.route)));
  }

  /** Move one lane left (-1) or right (+1). Takes over from the racing line. Returns true if the lane changed. */
  steer(dir: -1 | 1): boolean {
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
    if (!this.racingLine) return LANES[this.lane]!;
    return racingLineAt(this.route, this.ensureLine(), this.distanceM);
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
    const maxM = this.route.loop ? Math.max(this.route.lengthM, 100_000) : this.route.lengthM;
    return paceBot(this.route, powerW, this.phys, maxM);
  }

  private physicsFor(p: RiderProfile): PhysicsParams {
    return { ...DEFAULT_PHYSICS, massKg: totalMassKg(p), cdaM2: effectiveCdA(p), crr: p.crr };
  }

  setProfile(p: RiderProfile): void {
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
    if (t.trainerSpeedKmh != null) this.tel.trainerSpeedKmh = t.trainerSpeedKmh;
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

  pause(now: number): void {
    if (this.state !== 'riding') return;
    this.manualPause = true;
    this.toPaused(now);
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
    const dt = Math.min(1, Math.max(0, (now - this.lastTick) / 1000));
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
    this.distanceM += this.speedMs * dt;
    if (!this.route.loop && this.distanceM >= this.route.lengthM) {
      this.distanceM = this.route.lengthM;
    }
    this.movingMs += dt * 1000;
    this.lateralM = steerToward(this.lateralM, this.lateralTarget(), this.speedMs, dt);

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
        if (hr > this.hrCapBpm) this.capFactor = Math.max(0.5, this.capFactor - 0.02 * dt);
        else if (hr < this.hrCapBpm - 3) this.capFactor = Math.min(1, this.capFactor + 0.01 * dt);
      }
    }

    while (now >= this.nextSampleAt) {
      this.record(this.nextSampleAt, now);
      this.nextSampleAt += 1000;
    }
  }

  private record(t: number, now: number): void {
    const c = this.current(now);
    const pos = positionAt(this.route, this.distanceM);
    this.samples.push({
      t,
      powerW: c.powerW,
      cadenceRpm: c.cadenceRpm,
      heartRateBpm: c.heartRateBpm,
      speedMs: this.speedMs,
      distanceM: this.distanceM,
      altitudeM: elevationAt(this.route, this.distanceM),
      grade: gradeAt(this.route, this.distanceM),
      ...(pos ?? {}),
    });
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
        return this.simCommand(); // free-ride step or finished workout
      }
      case 'sim':
        return this.simCommand();
    }
  }

  private simCommand(): TrainerCommand {
    const road = this.state === 'ready' ? gradeAt(this.route, 0) : gradeAt(this.route, this.distanceM);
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
      routeId: this.route.id,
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
      trainerSpeedKmh: this.tel.trainerSpeedKmh ?? null,
      position: positionAt(this.route, this.distanceM),
      lateralM: Math.round(this.lateralM * 100) / 100,
      racingLine: this.racingLine,
      ghosts: this.ghosts.map((g) => ghostState(g, this.movingMs / 1000, this.distanceM, this.speedMs)),
      workout: this.workoutStatus(),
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
      routeId: this.route.id,
      routeName: this.route.name,
      geo: this.route.geo,
      samples: this.samples.slice(),
      laps,
      events,
      stats: computeStats(this.samples, this.startedAt, now),
      ...this.extras(),
    };
  }

  private extras(): Pick<RideRecord, 'workout' | 'standUp'> {
    return {
      workout: this.workout
        ? { id: this.workout.id, name: this.workout.name, completed: workoutAt(this.workout, this.workoutTimeS).done, ftpW: this.ftpW }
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
      routeId: this.route.id,
      routeName: this.route.name,
      geo: this.route.geo,
      samples: this.samples,
      laps: this.laps,
      events: this.events,
      stats: computeStats(this.samples, this.startedAt, now),
      ...this.extras(),
    };
  }
}
