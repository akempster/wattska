import { describe, expect, it } from 'vitest';
import { homeWorld, isRoadOpen, pathPose, roadById, routePath, WorldNav, worldShops } from '@neutron/core';
import { aheadLine, fitWorld, followRider, placeLabels, roadPart, toScreen } from '../src/views/map/draw.ts';

const world = homeWorld();
const length = (pts: { x: number; z: number }[]) => pts.slice(1).reduce((a, p, i) => a + Math.hypot(p.x - pts[i]!.x, p.z - pts[i]!.z), 0);

describe('map of the valley', () => {
  it('fits the whole world on the screen, north up', () => {
    const b = { x0: -4000, x1: 4000, z0: -7000, z1: 5000 };
    for (const [w, h] of [[375, 812], [812, 375]] as const) {
      const v = fitWorld(b, w, h, 40);
      const nw = toScreen(v, { x: b.x0, z: b.z0 });
      const se = toScreen(v, { x: b.x1, z: b.z1 });
      expect(nw.x).toBeGreaterThanOrEqual(39.9);
      expect(nw.y).toBeGreaterThanOrEqual(39.9);
      expect(se.x).toBeLessThanOrEqual(w - 39.9);
      expect(se.y).toBeLessThanOrEqual(h - 39.9);
    }
  });

  it('turns the small map so the way you are heading is up and your right is on the right', () => {
    for (const heading of [0, 1, 2.5, -2]) {
      const v = followRider({ x: 100, z: -50, heading }, 150, 150, 1500);
      const at = toScreen(v, { x: 100, z: -50 });
      const ahead = toScreen(v, { x: 100 + 200 * Math.cos(heading), z: -50 + 200 * Math.sin(heading) });
      const right = toScreen(v, { x: 100 - 200 * Math.sin(heading), z: -50 + 200 * Math.cos(heading) });
      expect(ahead.x).toBeCloseTo(at.x, 6);
      expect(ahead.y).toBeCloseTo(at.y - 20, 6);
      expect(right.x).toBeCloseTo(at.x + 20, 6);
    }
  });

  it('keeps price tags, place names and shops off each other', () => {
    const ctx = { font: '', measureText: (t: string) => ({ width: t.length * 7.5 }) as TextMetrics };
    // A new rider's map, which has the most tags there can be.
    const prices = new Map(world.roads.filter((r) => !isRoadOpen(world, { unlocked: [], openAll: false }, r.id)).map((r) => [r.id, '🔒 155']));
    const xs = world.roads.flatMap((r) => r.pts.map((p) => p.x));
    const zs = world.roads.flatMap((r) => r.pts.map((p) => p.z));
    const bounds = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
    for (const [w, h] of [[346, 420], [834, 247], [834, 420], [915, 412], [412, 915]] as const) {
      const v = fitWorld(bounds, w, h, 26);
      const { names, tags } = placeLabels(ctx, w, h, world, v, { names: true, prices });
      expect(tags.map((t) => t.road)).toEqual([...prices.keys()]);
      expect(tags.length).toBeGreaterThan(5);
      const shops = worldShops(world).map((s) => ({ text: s.name, ...toScreen(v, s), w: 16, h: 16 }));
      const all = [...names, ...tags, ...shops];
      all.forEach((a, i) => {
        expect(Math.min(a.x - a.w / 2, a.y - a.h / 2, w - a.x - a.w / 2, h - a.y - a.h / 2), `${a.text} on the ${w}×${h} map`).toBeGreaterThanOrEqual(0);
        for (const b of all.slice(i + 1)) {
          const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
          expect(apart, `${a.text} and ${b.text} on the ${w}×${h} map`).toBe(true);
        }
      });
    }
  });

  it('cuts out part of a road', () => {
    const L = roadById(world, 'coast-road').lengthM;
    expect(length(roadPart(world, 'coast-road', 500, 1700))).toBeCloseTo(1200, 3);
    expect(length(roadPart(world, 'coast-road', 0, L))).toBeCloseTo(L, 0);
    expect(roadPart(world, 'coast-road', L + 1, L + 2)).toEqual([]);
  });

  it('draws the way ahead from the rider, and stops at the end of the road', () => {
    const route = new WorldNav(world, world.courses.find((c) => c.id === 'valley-river-2')!).route();
    const path = routePath(route);
    const line = aheadLine(route, path, 1234, 800);
    expect(line[0]).toMatchObject({ x: pathPose(route, path, 1234).x, z: pathPose(route, path, 1234).z });
    expect(Math.abs(length(line) - 800)).toBeLessThan(route.spacingM + 10);
    expect(length(aheadLine(route, path, route.lengthM - 50, 800))).toBeLessThan(70);
  });
});
