import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, RideEngine } from '@neutron/core';
import { RideClock } from '../src/rideClock.ts';
import { allRoutes } from '../../../packages/core/test/fixtures.ts';

/** A device whose wall clock can be corrected under the ride, and a monotonic clock that can't. */
function device() {
  const t = { mono: 5000, wall: 1_700_000_000_000 };
  return {
    t,
    clock: new RideClock(
      () => t.mono,
      () => t.wall,
    ),
    /** Real time passes. */
    pass(ms: number) {
      t.mono += ms;
      t.wall += ms;
    },
  };
}

describe('ride clock', () => {
  it('starts at the wall-clock time, so ride files carry real times', () => {
    const d = device();
    expect(d.clock.now()).toBe(d.t.wall);
  });

  it('ignores the device correcting its clock', () => {
    const d = device();
    const start = d.clock.now();
    d.pass(10_000);
    d.t.wall -= 2200; // a network time sync steps the clock back
    d.pass(1000);
    expect(d.clock.now() - start).toBe(11_000);
    d.t.wall += 60_000; // or forwards
    expect(d.clock.now() - start).toBe(11_000);
  });

  it('runs faster when warped, without a jump at the change', () => {
    const d = device();
    d.pass(1000);
    const at = d.clock.now();
    d.clock.setWarp(10);
    expect(d.clock.now()).toBe(at);
    d.pass(1000);
    expect(d.clock.now() - at).toBe(10_000);
    d.clock.reset();
    expect(d.clock.now()).toBe(d.t.wall);
  });

  it("keeps the ride's recorded distance in step with its speed when the device clock steps back", () => {
    // What happened on 14 Dec: the wall clock went back ~2.2 s, samples paused while the
    // ride carried on, and the next sample showed 13 m from nowhere.
    const route = allRoutes().find((r) => r.id === 'flat')!;
    const d = device();
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, mode: 'sim', nav: null });
    eng.start(d.clock.now());
    for (let i = 0; i < 1200; i++) {
      d.pass(100);
      if (i === 600) d.t.wall -= 2200;
      const now = d.clock.now();
      eng.pushTelemetry({ powerW: 200, cadenceRpm: 90 }, now);
      eng.tick(now);
    }
    const s = eng.finish(d.clock.now()).samples;
    expect(s.length).toBeGreaterThanOrEqual(119);
    for (let i = 1; i < s.length; i++) {
      expect(s[i]!.t - s[i - 1]!.t).toBe(1000);
      const ridden = s[i]!.distanceM - s[i - 1]!.distanceM;
      expect(ridden).toBeLessThan(Math.max(s[i]!.speedMs, s[i - 1]!.speedMs) * 1.05 + 0.5);
    }
  });
});
