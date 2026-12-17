import { describe, expect, it } from 'vitest';
import { buildRoute, pathPose, routePath, type Route } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const lengthOf = (route: Route) => {
  const p = routePath(route);
  let s = 0;
  for (let i = 1; i < p.x.length; i++) s += Math.hypot(p.x[i]! - p.x[i - 1]!, p.z[i]! - p.z[i - 1]!);
  return { p, s };
};

describe('route path', () => {
  it('lays out every synthetic route at its own length, the same way each time', () => {
    for (const r of allRoutes()) {
      const { p, s } = lengthOf(r);
      const last = r.points.at(-1)!.d;
      // World courses cut their junction corners, so their ground path is a little shorter.
      expect(Math.abs(s - last) / last).toBeLessThan(r.world ? 0.02 : 0.01);
      // Built routes start at the origin; world courses where their line is (a village gate).
      if (!r.world) {
        expect(p.x[0]).toBeCloseTo(0);
        expect(p.z[0]).toBeCloseTo(0);
      }
      expect(Array.from(routePath(r).x)).toEqual(Array.from(p.x));
      if (r.loop) {
        // The last point is one step from the start.
        const gap = Math.hypot(p.x.at(-1)! - p.x[0]!, p.z.at(-1)! - p.z[0]!);
        expect(gap).toBeLessThan(r.spacingM * 1.5);
      }
    }
  });

  it('different routes get different shapes', () => {
    const [a, b] = allRoutes();
    expect(routePath(a!).x[100]).not.toBeCloseTo(routePath(b!).x[100]!);
  });

  it('projects real routes from their GPS track', () => {
    // About 1.1 km due north, then 1.1 km due east at 51.5° N.
    const pts = [
      { lat: 51.5, lon: -0.1, ele: 10 },
      { lat: 51.51, lon: -0.1, ele: 12 },
      { lat: 51.51, lon: -0.084, ele: 15 },
    ];
    const route = buildRoute('test', 'Test', pts, 'gpx');
    const p = routePath(route);
    const end = pathPose(route, p, route.lengthM);
    expect(end.x).toBeGreaterThan(1000);
    expect(end.z).toBeCloseTo(-1112, -1);
    const mid = pathPose(route, p, 500);
    // Heading north is −z.
    expect(mid.heading).toBeCloseTo(-Math.PI / 2, 1);
  });

  it('wraps poses on loops', () => {
    const r = allRoutes().find((x) => x.loop)!;
    const p = routePath(r);
    const a = pathPose(r, p, 1234);
    const b = pathPose(r, p, 1234 + r.lengthM * 2);
    expect(b.x).toBeCloseTo(a.x);
    expect(b.z).toBeCloseTo(a.z);
  });
});

describe('pathPose through junction corners', () => {
  it('turns smoothly, without a step at each road point', async () => {
    const { builtInWorld, courseRoute, pathPose: pose, routePath: rp } = await import('../src/index.ts');
    const world = builtInWorld();
    for (const course of world.courses) {
      const route = courseRoute(world, course);
      const path = rp(route);
      let worstJump = 0;
      let worstStep = 0;
      let prev = pose(route, path, 0);
      for (let d = 0.25; d < route.lengthM; d += 0.25) {
        const p = pose(route, path, d);
        const turn = Math.abs(Math.atan2(Math.sin(p.heading - prev.heading), Math.cos(p.heading - prev.heading)));
        // Not at the loop's join, which is a short straight hop.
        if (!route.loop || (d > 20 && d < route.lengthM - 20)) worstJump = Math.max(worstJump, turn);
        // Position moves on smoothly too: about as far as the distance ridden.
        worstStep = Math.max(worstStep, Math.hypot(p.x - prev.x, p.z - prev.z));
        prev = p;
      }
      expect(worstStep, course.id).toBeLessThan(0.5);
      // 0.25 m at a time round an 18 m radius is 0.014 rad; anything near the old 10 m steps would be far more.
      expect(worstJump, course.id).toBeLessThan(0.03);
    }
  });
});
