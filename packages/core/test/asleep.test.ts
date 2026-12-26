import { describe, expect, it } from 'vitest';
import { clockS, decodeFit, decodeFitDetail, DEFAULT_PROFILE, encodeFit, powerCurve, RideEngine } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const START = Date.UTC(2026, 11, 20, 9);

/** 5 minutes at 180 W, the app stopped for `stopMs`, one reading of 400 W as it wakes, then 5 more minutes at 180 W. */
function rideWithStop(stopMs: number) {
  const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
  let now = START;
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 180, cadenceRpm: 90, heartRateBpm: 130 }, now);
      eng.tick(now);
    }
  };
  eng.start(now);
  run(300);
  const before = { n: eng.checkpoint(now).samples.length, d: eng.distanceM, movingMs: eng.movingMs, v: eng.speedMs };
  now += stopMs;
  eng.pushTelemetry({ powerW: 400, cadenceRpm: 90, heartRateBpm: 130 }, now);
  eng.tick(now);
  const woke = { n: eng.checkpoint(now).samples.length, d: eng.distanceM, movingMs: eng.movingMs };
  run(300);
  return { before, woke, ride: eng.finish(now) };
}

describe('when the app is asleep during a ride', () => {
  const { before, woke, ride } = rideWithStop(60_000);
  const bests = powerCurve(ride.samples.map((s) => s.powerW ?? 0), [5, 60, 300], clockS(ride.samples));

  it("makes nothing up for the time it wasn't there", () => {
    expect(woke.n - before.n).toBeLessThanOrEqual(1);
    expect(woke.d).toBe(before.d);
    expect(woke.movingMs).toBe(before.movingMs);
    expect(bests[60]).toBeLessThan(190);
    expect(bests[300]).toBeLessThanOrEqual(181);
    expect(bests[5]).toBeLessThan(230); // the one reading counts for its own second
  });

  it('saves a valid ride, with the time away as a pause', () => {
    const fit = encodeFit(ride);
    const s = decodeFit(fit);
    expect(s.ok).toBe(true);
    expect(s.totalTimerS).toBeCloseTo(600, -1);
    expect(s.totalElapsedS).toBeCloseTo(660, -1);
    const t = decodeFitDetail(fit).t;
    expect(Math.max(...t.slice(1).map((x, i) => x - t[i]!))).toBeGreaterThanOrEqual(60);
    expect(ride.events.map((e) => e.type)).toEqual(['start', 'stop', 'start', 'stop']);
  });

  it('rides through a short hiccup, distance and all', () => {
    const { before, woke } = rideWithStop(2500);
    expect(woke.n - before.n).toBeGreaterThanOrEqual(2);
    expect(woke.movingMs - before.movingMs).toBe(2500);
    expect((woke.d - before.d) / 2.5).toBeCloseTo(before.v, 0);
  });
});
