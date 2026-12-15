import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, extrapolateSnapshot, isLiveFrame, RideEngine, type LiveFrame } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

function frame(): LiveFrame {
  const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
  let now = 1_000_000;
  eng.start(now);
  for (let i = 0; i < 100; i++) {
    now += 100;
    eng.pushTelemetry({ powerW: 200, cadenceRpm: 90 }, now);
    eng.tick(now);
  }
  return { v: 1, snap: eng.snapshot(now), ftpW: 250, hud: ['power'], standUp: null, standUpScore: { completed: 0, prompted: 0, streak: 0 } };
}

describe('live frames', () => {
  it('accepts a real frame and rejects junk', () => {
    const f = frame();
    expect(isLiveFrame(f)).toBe(true);
    expect(isLiveFrame(JSON.parse(JSON.stringify(f)))).toBe(true);
    expect(isLiveFrame(null)).toBe(false);
    expect(isLiveFrame({ v: 1 })).toBe(false);
    expect(isLiveFrame({ ...f, v: 2 })).toBe(false);
    expect(isLiveFrame({ ...f, snap: { ...f.snap, distanceM: Number.NaN } })).toBe(false);
    expect(isLiveFrame({ ...f, snap: { ...f.snap, rideId: '' } })).toBe(false);
  });

  it('moves a riding snapshot on at its speed, up to 2 s', () => {
    const s = { ...frame().snap, speedMs: 10, distanceM: 500, lapDistanceM: 500, state: 'riding' as const, autoPaused: false };
    expect(extrapolateSnapshot(s, 500, true).distanceM).toBeCloseTo(505);
    expect(extrapolateSnapshot(s, 500, true).movingMs).toBe(s.movingMs + 500);
    expect(extrapolateSnapshot(s, 10_000, true).distanceM).toBeCloseTo(520);
    // Point-to-point routes stop at the finish.
    expect(extrapolateSnapshot({ ...s, routeLengthM: 502 }, 1000, false).distanceM).toBe(502);
    // Not while paused or on the start line.
    expect(extrapolateSnapshot({ ...s, state: 'paused' }, 1000, true)).toEqual({ ...s, state: 'paused' });
    expect(extrapolateSnapshot({ ...s, autoPaused: true }, 1000, true).distanceM).toBe(500);
  });
});
