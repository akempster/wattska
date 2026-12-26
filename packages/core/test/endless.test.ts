import { describe, expect, it } from 'vitest';
import { buildRoute, decodeFit, DEFAULT_PROFILE, elevationAt, encodeFit, endlessRoute, gradeAt, haversine, pathPose, positionAt, RideEngine, routePath, type Route, type TrackPoint } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const M = 1 / 111_195; // a metre of latitude, in degrees
/** North from 50 N, climbing 3 %. */
const oneWay = (lengthM: number): Route =>
  buildRoute('r-up', 'Up', Array.from({ length: lengthM / 10 + 1 }, (_, i): TrackPoint => ({ lat: 50 + i * 10 * M, lon: 1, ele: 100 + i * 0.3 })), 'gpx');
/** A circle that stops `gapM` short of its start and ends `riseM` higher, as GPS does. */
const circle = (lengthM: number, gapM: number, riseM: number): Route => {
  const r = lengthM / (2 * Math.PI);
  const n = Math.round((lengthM - gapM) / 10);
  const track = Array.from({ length: n + 1 }, (_, i): TrackPoint => {
    const a = (i * 10) / r;
    return { lat: 50 + r * Math.sin(a) * M, lon: 1 + ((r * (1 - Math.cos(a))) * M) / Math.cos((50 * Math.PI) / 180), ele: 100 + 20 * Math.sin(a) + (riseM * i) / n };
  });
  return buildRoute('r-round', 'Round', track, 'gpx');
};
const apart = (r: Route, a: number, b: number) => {
  const p = positionAt(r, a)!;
  const q = positionAt(r, b)!;
  return haversine(p.lat, p.lon, q.lat, q.lon);
};
/** No step in the road or its height anywhere, over the join included. */
function smooth(r: Route): void {
  for (let d = 0; d < r.lengthM * 1.5; d += r.spacingM) {
    expect(apart(r, d, d + r.spacingM)).toBeLessThan(r.spacingM * 1.5);
    expect(Math.abs(elevationAt(r, d + r.spacingM) - elevationAt(r, d))).toBeLessThan(1);
  }
}

describe('an imported route ridden past its end', () => {
  it('turns back at the end of a one-way road', () => {
    const stored = oneWay(1000);
    const r = endlessRoute(stored);
    const end = stored.lengthM;
    expect(r).toMatchObject({ loop: true, turnsBackAtM: end, lengthM: 2 * end });
    expect(stored.loop).toBe(false);
    smooth(r);
    expect(apart(r, end - 300, end + 300)).toBeLessThan(0.5);
    expect(gradeAt(r, end - 400)).toBeCloseTo(0.03, 2);
    expect(gradeAt(r, end + 400)).toBeCloseTo(-0.03, 2);
    expect(endlessRoute(r)).toBe(r);
  });

  it('faces along the road all the way, and the other way at once at each end', () => {
    const r = endlessRoute(oneWay(1000));
    const path = routePath(r);
    const end = r.turnsBackAtM!;
    const north = -Math.PI / 2; // x east, z south
    for (let d = 0.5; d < r.lengthM * 1.5; d += 1) {
      const back = d % r.lengthM > end;
      const p = pathPose(r, path, d);
      expect(Math.cos(p.heading - north)).toBeCloseTo(back ? -1 : 1, 6);
      expect(Math.abs(-p.z - (back ? r.lengthM - (d % r.lengthM) : d % r.lengthM))).toBeLessThan(1);
    }
  });

  it.each([[0, 0], [4, 1], [60, 5], [190, -12]])('goes round again when it ends %i m from its start and %i m higher', (gap, rise) => {
    const r = endlessRoute(circle(5000, gap, rise));
    expect(r.loop).toBe(true);
    expect(r.turnsBackAtM).toBeUndefined();
    expect(Math.abs(r.lengthM - 5000)).toBeLessThan(30);
    smooth(r);
  });

  it("doesn't take a gap or a climb for a round trip", () => {
    expect(endlessRoute(circle(5000, 400, 0)).turnsBackAtM).toBeDefined();
    expect(endlessRoute(circle(5000, 20, 60)).turnsBackAtM).toBeDefined();
  });

  it('leaves the built-in routes alone', () => {
    for (const r of allRoutes().filter((x) => x.loop || x.world)) expect(endlessRoute(r)).toBe(r);
  });

  it('says when each end is reached, marks a lap there and keeps counting', () => {
    const route = endlessRoute(oneWay(1000));
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    let now = Date.UTC(2026, 11, 20, 9);
    eng.start(now);
    const next: (string | undefined)[] = [];
    while (eng.distanceM < 2500) {
      now += 100;
      eng.pushTelemetry({ powerW: 220, cadenceRpm: 90 }, now);
      eng.tick(now);
      const f = eng.snapshot(now).finish!;
      if (f.next !== next.at(-1)) next.push(f.next);
      expect(f.toM!).toBeLessThanOrEqual(route.turnsBackAtM!);
    }
    expect(next).toEqual(['end', 'start', 'end']);
    expect(eng.lapsDone).toBe(2);
    const fit = decodeFit(encodeFit(eng.finish(now)));
    expect(fit.ok).toBe(true);
    expect(fit.totalDistanceM!).toBeGreaterThan(2450);
  });
});
