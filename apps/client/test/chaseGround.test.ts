import { describe, expect, it } from 'vitest';
import { homeWorld, routePath, type Route } from '@wattska/core';
import { Ground, groundMesh, groundSampler, LIFT, ROAD_W, routeLine, worldLines } from '../src/views/chase/scene.ts';
import { allRoutes } from '../../../packages/core/test/fixtures.ts';

/** How far the ground rises above the road surface, worst case, across the road's width. */
function worstPokeThrough(route: Route): { m: number; at: number } {
  const path = routePath(route);
  // Courses in the world are drawn as part of it, with every other road.
  const lines = route.world ? worldLines(homeWorld()) : [routeLine(route, path)];
  const pos = groundMesh(new Ground(lines, 1), lines).geometry.getAttribute('position').array;
  const below = groundSampler(pos, Array.from({ length: pos.length / 3 }, (_, i) => i));
  let worst = { m: -Infinity, at: 0 };
  const n = path.x.length;
  for (let i = 0; i < n; i++) {
    const a = route.loop ? (i - 1 + n) % n : Math.max(0, i - 1);
    const b = route.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
    const h = Math.atan2(path.z[b]! - path.z[a]!, path.x[b]! - path.x[a]!);
    const rx = -Math.sin(h);
    const rz = Math.cos(h);
    const road = (route.points[i]!.y ?? route.points[i]!.ele) + LIFT;
    for (const off of [-ROAD_W / 2, -1.2, 0, 1.2, ROAD_W / 2]) {
      const y = below(path.x[i]! + rx * off, path.z[i]! + rz * off);
      if (y !== null && y - road > worst.m) worst = { m: y - road, at: route.points[i]!.d };
    }
  }
  return worst;
}

describe('3D ground', () => {
  for (const route of allRoutes())
    it(`stays under the road on ${route.name}`, () => {
      const w = worstPokeThrough(route);
      // The asphalt sits LIFT above its centre-line height; the ground must stay clearly under it.
      expect(w.m, `ground ${w.m.toFixed(2)} m above the road at ${Math.round(w.at)} m`).toBeLessThan(-0.1);
    });
});
