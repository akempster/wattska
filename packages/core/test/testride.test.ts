import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, RideEngine } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const route = allRoutes().find((r) => r.id === 'rolling')!;

/** Pedal at 200 W from `fromS` to `toS` seconds, ticking at 10 Hz. */
function pedal(eng: RideEngine, fromS: number, toS: number): void {
  for (let t = fromS * 10; t <= toS * 10; t++) {
    eng.pushTelemetry({ powerW: 200, cadenceRpm: 90 }, t * 100);
    eng.tick(t * 100);
  }
}

describe('test rides', () => {
  it('drops numbered markers with where and how fast, and keeps them in the record', () => {
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, test: 'sim' });
    expect(eng.mark(0)).toBeNull(); // not started yet
    eng.start(0);
    pedal(eng, 0, 60);
    const a = eng.mark(60_000, '3D · High 2× · 55 fps')!;
    pedal(eng, 60, 90);
    const b = eng.mark(90_000)!;
    expect(a.n).toBe(1);
    expect(b.n).toBe(2);
    expect(a.distanceM).toBeGreaterThan(100);
    expect(b.distanceM).toBeGreaterThan(a.distanceM);
    expect(a.powerW).toBe(200);
    expect(a.view).toBe('3D · High 2× · 55 fps');
    expect(a.road).toBe(route.name);

    const cp = eng.checkpoint(90_000);
    expect(cp.test).toBe('sim');
    expect(cp.markers?.map((m) => m.n)).toEqual([1, 2]);
    const rec = eng.finish(90_000);
    expect(rec.test).toBe('sim');
    expect(rec.markers).toHaveLength(2);
    // The record holds copies: a note added later doesn't change the engine's own.
    rec.markers![0]!.note = 'trees flicker here';
    expect(eng.markers[0]!.note).toBeUndefined();
  });

  it("doesn't mark or flag a normal ride", () => {
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    eng.start(0);
    pedal(eng, 0, 20);
    expect(eng.mark(20_000)).toBeNull();
    const rec = eng.finish(20_000);
    expect(rec.test).toBeUndefined();
    expect(rec.markers).toBeUndefined();
  });
});
