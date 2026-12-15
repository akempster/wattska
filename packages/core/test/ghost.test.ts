import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROFILE,
  ghostDistanceAt,
  ghostFromRecords,
  ghostState,
  ghostTimeAt,
  RideEngine,
  thinGhost,
  type GhostTrack,
} from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const steady = (speed: number, seconds: number): GhostTrack => ({
  id: 'g',
  label: 'Ghost',
  kind: 'self',
  t: Array.from({ length: seconds + 1 }, (_, i) => i),
  d: Array.from({ length: seconds + 1 }, (_, i) => i * speed),
});

describe('ghost tracks', () => {
  it('interpolates distance and time both ways', () => {
    const g = steady(10, 100);
    expect(ghostDistanceAt(g, 12.5)).toBeCloseTo(125);
    expect(ghostTimeAt(g, 125)).toBeCloseTo(12.5);
    expect(ghostDistanceAt(g, 500)).toBe(1000); // stays at its finish
    expect(ghostTimeAt(g, 1001)).toBeNull();
  });

  it('gives a positive gap when the ghost is ahead, negative when behind', () => {
    const g = steady(10, 100);
    // After 50 s the ghost has done 500 m; the rider at 400 m is 10 s behind.
    expect(ghostState(g, 50, 400, 8).gapS).toBeCloseTo(10);
    expect(ghostState(g, 50, 600, 12).gapS).toBeCloseTo(-10);
  });

  it('estimates the gap past the ghost’s finish from distance and speed', () => {
    const g = steady(10, 10); // finishes at 100 m
    const s = ghostState(g, 20, 160, 10);
    expect(s.distanceM).toBe(100);
    expect(s.gapS).toBeCloseTo(-6);
  });

  it('takes pauses and missing distances out of a recorded ride', () => {
    const times = [0, 1, 2, 3, 63, 64, 65];
    const dists = [0, 8, 16, null, 24, 32, 40];
    const g = ghostFromRecords({ id: 'r', label: 'Last ride', kind: 'self' }, times, dists)!;
    // The 60 s pause becomes 1 s of moving time.
    expect(g.t).toEqual([0, 1, 2, 3, 4, 5]);
    expect(g.d).toEqual([0, 8, 16, 24, 32, 40]);
  });

  it('never lets distance go backwards and starts from zero', () => {
    const g = ghostFromRecords({ id: 'r', label: 'x', kind: 'self' }, [0, 1, 2, 3], [100, 110, 105, 120])!;
    expect(g.d).toEqual([0, 10, 10, 20]);
  });

  it('thins a long track but keeps the finish', () => {
    const g = thinGhost(steady(10, 101), 5);
    expect(g.t.length).toBe(22);
    expect(g.t.at(-1)).toBe(101);
    expect(ghostDistanceAt(g, 101)).toBe(1010);
  });
});

describe('ghosts in a ride', () => {
  it('a pace bot at your own power stays level with you', () => {
    const route = allRoutes().find((r) => r.id === 'climb')!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, id: 'g' });
    eng.ghosts = [eng.paceBot(200)];
    let now = 0;
    eng.start(now);
    for (let i = 0; i < 600 * 10; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 200, cadenceRpm: 85 }, now);
      eng.tick(now);
    }
    const [bot] = eng.snapshot(now).ghosts;
    expect(bot!.kind).toBe('bot');
    expect(Math.abs(bot!.distanceM - eng.distanceM)).toBeLessThan(30);
    expect(Math.abs(bot!.gapS)).toBeLessThan(5);
  });

  it('a stronger bot pulls ahead', () => {
    const route = allRoutes().find((r) => r.id === 'climb')!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, id: 'g' });
    eng.ghosts = [eng.paceBot(300)];
    let now = 0;
    eng.start(now);
    for (let i = 0; i < 300 * 10; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 200, cadenceRpm: 85 }, now);
      eng.tick(now);
    }
    const [bot] = eng.snapshot(now).ghosts;
    expect(bot!.distanceM).toBeGreaterThan(eng.distanceM + 100);
    expect(bot!.gapS).toBeGreaterThan(10);
  });
});
