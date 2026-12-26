import { describe, expect, it } from 'vitest';
import {
  BUILTIN_WORKOUTS,
  DEFAULT_FEEL,
  DEFAULT_PROFILE,
  DEFAULT_STANDUP,
  decodeFit,
  encodeFit,
  parseZwo,
  ftpTestEstimate,
  normalizedPower,
  powerCurve,
  rampTestFtp,
  RideEngine,
  StandUpCoach,
  stepTarget,
  testHeldBack,
  workoutAt,
  workoutDuration,
} from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const ZWO = `<workout_file>
  <author>someone</author>
  <name>Test &amp; intervals</name>
  <description><![CDATA[A short test]]></description>
  <sportType>bike</sportType>
  <workout>
    <Warmup Duration="300" PowerLow="0.4" PowerHigh="0.7"/>
    <IntervalsT Repeat="3" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="100"/>
    <SteadyState Duration="120" Power="0.8"><textevent timeoffset="10" message="hi"/></SteadyState>
    <FreeRide Duration="60"/>
    <Cooldown Duration="180" PowerLow="0.6" PowerHigh="0.4"/>
  </workout>
</workout_file>`;

describe('workouts', () => {
  it('parses .zwo files including repeats', () => {
    const w = parseZwo(ZWO, 'z1');
    expect(w.name).toBe('Test &amp; intervals');
    expect(w.description).toBe('A short test');
    expect(w.steps).toHaveLength(1 + 6 + 1 + 1 + 1);
    expect(workoutDuration(w)).toBe(300 + 3 * 90 + 120 + 60 + 180);
    expect(w.steps[1]).toMatchObject({ kind: 'steady', durationS: 60, start: 1.2, cadenceRpm: 100 });
    expect(w.steps[8]!.kind).toBe('free');
  });

  it('rejects files without steps', () => {
    expect(() => parseZwo('<workout_file><workout></workout></workout_file>', 'x')).toThrow();
  });

  it('interpolates ramps and resolves FTP targets', () => {
    const w = parseZwo(ZWO, 'z1');
    const p = workoutAt(w, 150);
    expect(p.index).toBe(0);
    expect(stepTarget(p.step!, p.stepElapsedS, 200)).toBeCloseTo((0.4 + 0.3 * 0.5) * 200);
    expect(workoutAt(w, 10_000).done).toBe(true);
  });

  it('drives ERG targets through the ride engine, with laps per step', () => {
    const w = BUILTIN_WORKOUTS.find((x) => x.id === 'sweetspot-3x10')!;
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: { ...DEFAULT_PROFILE, ftpW: 250 }, workout: w });
    expect(eng.mode).toBe('workout');
    let now = Date.UTC(2026, 11, 5);
    eng.start(now);
    for (let i = 0; i < 11 * 60 * 10; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 220, cadenceRpm: 90, heartRateBpm: 140 }, now);
      eng.tick(now);
    }
    // 11 min in: first sweet-spot interval at 89 % of 250 W.
    expect(eng.command()).toEqual({ kind: 'erg', watts: 223 });
    eng.intensityPct = 90;
    expect(eng.command()).toEqual({ kind: 'erg', watts: 200 });
    const s = eng.snapshot(now).workout!;
    expect(s.index).toBe(1);
    expect(s.nextTargetW).toBe(Math.round(0.55 * 250 * 0.9));
    eng.skipStep();
    expect(eng.snapshot(now).workout!.index).toBe(2);
    const rec = eng.finish(now);
    expect(rec.laps.length).toBeGreaterThanOrEqual(2);
    expect(rec.workout).toMatchObject({ id: 'sweetspot-3x10', completed: false, ftpW: 250 });
    expect(decodeFit(encodeFit(rec)).ok).toBe(true);
  });

  it('eases off when heart rate is over the cap', () => {
    const w = BUILTIN_WORKOUTS.find((x) => x.id === 'endurance-45')!;
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: { ...DEFAULT_PROFILE, ftpW: 200 }, workout: w, hrCapBpm: 120 });
    let now = 0;
    eng.start(now);
    for (let i = 0; i < 600; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 100, heartRateBpm: 150 }, now);
      eng.tick(now);
    }
    const s = eng.snapshot(now).workout!;
    expect(s.hrCapped).toBe(true);
    const uncapped = Math.round((0.45 + (0.2 * 60) / 480) * 200);
    expect(s.targetW!).toBeLessThan(uncapped);
  });

  it("remembers that the cap held a ramp test back, so it can't give an FTP", () => {
    const ramp = (hr: number, hrCapBpm?: number) => {
      const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE, workout: BUILTIN_WORKOUTS.find((x) => x.id === 'ramp-test')!, hrCapBpm });
      let now = 0;
      eng.start(now);
      for (let i = 0; i < 9000; i++) {
        now += 100;
        // The rider holds what's asked.
        eng.pushTelemetry({ powerW: eng.workoutTarget() ?? 0, heartRateBpm: i < 6000 ? 120 : hr }, now);
        eng.tick(now);
      }
      return { target: eng.workoutTarget(), workout: eng.finish(now).workout };
    };
    const free = ramp(170);
    const under = ramp(150, 160);
    const held = ramp(170, 160);
    expect(under.target).toBe(free.target);
    expect(held.target!).toBeLessThan(free.target!);
    expect([free, under, held].map((r) => testHeldBack(r.workout))).toEqual([false, false, true]);
    expect(testHeldBack({ id: 'ftp-20', hrCapped: true })).toBe(false); // its 20 minutes have no target to lower
  });

  it('uses free-ride steps as simulation', () => {
    const w = parseZwo(ZWO, 'z');
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE, workout: w });
    eng.skipStep();
    for (let i = 0; i < 7; i++) eng.skipStep(); // land on the free ride
    expect(eng.snapshot(0).workout!.kind).toBe('free');
    expect(eng.command().kind).toBe('sim');
  });

  it('keeps the trainer on a flat road during free-ride steps, whatever the route does', () => {
    const climb = allRoutes().find((r) => r.id === 'climb')!;
    const eng = new RideEngine({ route: climb, profile: DEFAULT_PROFILE, workout: BUILTIN_WORKOUTS.find((x) => x.id === 'ftp-20')! });
    eng.start(0);
    while (eng.snapshot(0).workout!.kind !== 'free') eng.skipStep();
    eng.distanceM = 3000; // on the climb
    const c = eng.command();
    expect(c.kind).toBe('sim');
    if (c.kind === 'sim') expect(Math.abs(c.params.grade)).toBeLessThan(0.02);
  });

  it('brings the hills back over half a minute once the workout is over', () => {
    const climb = allRoutes().find((r) => r.id === 'climb')!;
    const profile = { ...DEFAULT_PROFILE, shifting: 'real' as const };
    const eng = new RideEngine({ route: climb, profile, workout: parseZwo(ZWO, 'z') });
    const road = new RideEngine({ route: climb, profile });
    let now = 0;
    eng.start(now);
    road.start(now);
    eng.hillsReach = true;
    const grade = (e: RideEngine) => {
      e.distanceM = 3000; // held here, on the climb
      const c = e.command();
      return c.kind === 'sim' ? c.params.grade : null;
    };
    const ride = (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        now += 100;
        eng.pushTelemetry({ powerW: 200 }, now);
        eng.tick(now);
      }
    };
    while (!eng.snapshot(now).workout!.done) eng.skipStep();
    const full = grade(road)!;
    expect(full).toBeGreaterThan(0.015);
    expect(grade(eng)).toBeCloseTo(0, 3);
    ride(15);
    expect(grade(eng)! / full).toBeCloseTo(0.5, 1);
    ride(20);
    expect(grade(eng)).toBeCloseTo(full, 6);
    // From here it's ridden at the rider's difficulty; before, at none.
    expect(eng.difficultySoFar.map((d) => d.pct)).toEqual([null, DEFAULT_FEEL.difficultyPct]);
  });
});

describe('power curve', () => {
  it('finds mean-maximal power', () => {
    const p = [...Array(100).fill(100), ...Array(60).fill(400), ...Array(100).fill(150)];
    const c = powerCurve(p);
    expect(c[1]).toBe(400);
    expect(c[60]).toBe(400);
    expect(c[120]).toBe(Math.round((60 * 400 + 60 * 150) / 120));
    expect(c[300]).toBeUndefined();
    expect(rampTestFtp(p)).toBe(300);
  });

  /** Seconds at a power, each block starting `rest` s after the last ended. */
  const blocks = (n: number, seconds: number, watts: number, rest: number) => {
    const p: number[] = [];
    const t: number[] = [];
    for (let b = 0; b < n; b++) for (let i = 0; i < seconds; i++) (p.push(watts), t.push(b * (seconds + rest) + i));
    return { p, t };
  };

  it("doesn't join efforts up across a rest", () => {
    const { p, t } = blocks(4, 300, 250, 600);
    expect(powerCurve(p)[1200]).toBe(250); // no times: taken as ridden in one go
    const c = powerCurve(p, undefined, t);
    expect(c[300]).toBe(250);
    expect(c[600]).toBe(125);
    // The best 20 minutes by the clock hold two of the four efforts.
    expect(c[1200]).toBe(125);
    expect(c[1800]).toBeUndefined(); // only 20 minutes were ridden
    expect(ftpTestEstimate('ftp-20', p, t)).toBe(119);
  });

  it('counts a short stop as the few seconds it was', () => {
    const { p, t } = blocks(2, 600, 200, 20);
    expect(powerCurve(p, [1200], t)[1200]).toBe(Math.round((200 * 1180) / 1200));
    // A clock that skips a second or two hasn't stopped.
    const late = blocks(2, 600, 200, 2);
    expect(powerCurve(late.p, [1200], late.t)[1200]).toBe(200);
  });

  it('copes with a rest far longer than any effort', () => {
    const { p, t } = blocks(2, 3600, 200, 86_400);
    expect(powerCurve(p, undefined, t)).toMatchObject({ 3600: 200, 7200: 100 });
  });

  it('lets normalised power fall away over a rest, without averaging the rest in', () => {
    const { p, t } = blocks(4, 300, 250, 600);
    const np = normalizedPower(p, t)!;
    expect(normalizedPower(p)).toBeCloseTo(250);
    expect(np).toBeLessThan(250);
    expect(np).toBeGreaterThan(240);
    const one = blocks(1, 1200, 250, 0);
    expect(normalizedPower(one.p, one.t)).toBeCloseTo(250);
  });
});

describe('stand-up coach', () => {
  it('prompts on a timer and at climbs, counting completions and skips', () => {
    const c = new StandUpCoach({ ...DEFAULT_STANDUP, enabled: true, everyMin: 5 });
    expect(c.update(100, 0, true)).toBeNull();
    const p = c.update(300, 0, true)!;
    expect(p.reason).toBe('timer');
    expect(c.update(310, 0, true)!.remainingS).toBe(10);
    expect(c.update(320, 0, true)).toBeNull();
    expect(c.completed).toBe(1);
    expect(c.update(400, 0.06, true)).toBeNull(); // too soon after the last one
    expect(c.update(450, 0.06, true)!.reason).toBe('climb');
    c.skip(455);
    expect(c.stats).toEqual({ prompted: 2, completed: 1 });
    expect(c.streak).toBe(0);
  });

  it('does nothing when disabled', () => {
    const c = new StandUpCoach(DEFAULT_STANDUP);
    expect(c.update(10_000, 0.1, true)).toBeNull();
  });
});

describe('20-minute FTP test', () => {
  it('estimates FTP as 95 % of the best 20 minutes', async () => {
    const { ftp20Estimate, BUILTIN_WORKOUTS, workoutDuration } = await import('../src/index.ts');
    const p = [...Array(600).fill(150), ...Array(1200).fill(260), ...Array(600).fill(120)];
    expect(ftp20Estimate(p)).toBe(247);
    expect(ftpTestEstimate('ftp-20', p)).toBe(247);
    expect(ftpTestEstimate('endurance-45', p)).toBeUndefined();
    expect(ftp20Estimate(Array(600).fill(300))).toBeNull(); // too short
    const w = BUILTIN_WORKOUTS.find((x) => x.id === 'ftp-20')!;
    expect(w.special).toBe('ftp-20');
    expect(workoutDuration(w) / 60).toBe(60);
  });
});
