import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANE,
  LANES,
  nearestLane,
  racingLine,
  racingLineAt,
  RideEngine,
  routePath,
  steerToward,
  DEFAULT_PROFILE,
  type Route,
} from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const route = (id: string): Route => allRoutes().find((r) => r.id === id)!;

describe('lanes', () => {
  it('keeps left by default and finds the nearest lane', () => {
    expect(LANES[DEFAULT_LANE]).toBeLessThan(0);
    expect(nearestLane(-5)).toBe(0);
    expect(nearestLane(5)).toBe(LANES.length - 1);
    expect(nearestLane(LANES[2]! + 0.1)).toBe(2);
  });

  it('drifts across the road only while rolling', () => {
    expect(steerToward(-1.2, 0.8, 0, 1)).toBe(-1.2);
    const moved = steerToward(-1.2, 0.8, 10, 0.5);
    expect(moved).toBeGreaterThan(-1.2);
    expect(moved).toBeLessThan(0.8);
    expect(steerToward(-1.2, -1.1, 10, 1)).toBe(-1.1);
  });
});

describe('racing line', () => {
  it('uses the whole road on a winding route, and stays on it', () => {
    const r = route('rolling');
    const path = routePath(r);
    const line = racingLine(r, path);
    let left = 0;
    let right = 0;
    for (const o of line) {
      expect(Math.abs(o)).toBeLessThanOrEqual(2.2 + 1e-6);
      if (o < -1) left++;
      if (o > 1) right++;
    }
    // A winding road has bends both ways.
    expect(left).toBeGreaterThan(0);
    expect(right).toBeGreaterThan(0);
  });

  it('goes to the right on a right-hand bend', () => {
    // A straight, then a 50 m radius quarter turn to the right (x east, z south: right of east is south).
    const spacing = 5;
    const pts: { x: number; z: number }[] = [];
    for (let i = 0; i < 40; i++) pts.push({ x: i * spacing, z: 0 });
    const R = 50;
    const cx = 39 * spacing;
    for (let a = spacing / R; a <= Math.PI / 2; a += spacing / R) pts.push({ x: cx + R * Math.sin(a), z: R - R * Math.cos(a) });
    for (let i = 1; i < 40; i++) pts.push({ x: cx + R, z: R + i * spacing });
    const r: Route = {
      id: 't',
      name: 't',
      points: pts.map((_, i) => ({ d: i * spacing, ele: 0 })),
      spacingM: spacing,
      lengthM: (pts.length - 1) * spacing,
      loop: false,
      geo: false,
      source: 'synthetic',
    };
    const line = racingLine(r, { x: Float32Array.from(pts, (p) => p.x), z: Float32Array.from(pts, (p) => p.z) } as never);
    const apex = (39 + 8) * spacing; // halfway round the bend
    expect(racingLineAt(r, line, apex)).toBeGreaterThan(1.5);
    // On the way in it is already drifting right, the shortest way to the apex.
    expect(racingLineAt(r, line, 30 * spacing)).toBeGreaterThan(0);
    expect(racingLineAt(r, line, 30 * spacing)).toBeLessThan(racingLineAt(r, line, apex));
  });
});

describe('steering in a ride', () => {
  const start = (racing = false) => {
    const eng = new RideEngine({ route: route('rolling'), profile: DEFAULT_PROFILE, racingLine: racing });
    eng.start(0);
    eng.pushTelemetry({ powerW: 250, cadenceRpm: 90 }, 0);
    return eng;
  };
  const ride = (eng: RideEngine, fromS: number, toS: number) => {
    for (let t = fromS * 10; t <= toS * 10; t++) {
      eng.pushTelemetry({ powerW: 250, cadenceRpm: 90 }, t * 100);
      eng.tick(t * 100);
    }
  };

  it('moves a lane at a time and reports it in the snapshot', () => {
    const eng = start();
    ride(eng, 0, 20);
    expect(eng.snapshot(20_000).lateralM).toBeCloseTo(LANES[DEFAULT_LANE]!, 1);
    expect(eng.steer(1)).toBe(true);
    ride(eng, 20, 30);
    expect(eng.snapshot(30_000).lateralM).toBeCloseTo(LANES[DEFAULT_LANE + 1]!, 1);
    expect(eng.steer(-1)).toBe(true);
    expect(eng.steer(-1)).toBe(true);
    expect(eng.steer(-1)).toBe(false); // already at the left edge
  });

  it('hands the racing line back to lanes when you steer', () => {
    const eng = start(true);
    ride(eng, 0, 60);
    expect(eng.snapshot(60_000).racingLine).toBe(true);
    const before = eng.lateralM;
    eng.steer(1);
    expect(eng.racingLine).toBe(false);
    expect(LANES[eng.lane]).toBeGreaterThan(before - 0.6);
  });

  it('does not change the distance ridden', () => {
    const a = start(false);
    const b = start(true);
    ride(a, 0, 120);
    ride(b, 0, 120);
    expect(b.distanceM).toBeCloseTo(a.distanceM, 6);
  });
});
