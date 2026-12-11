import { describe, expect, it } from 'vitest';
import { builtInWorld, courseRoute, exits, gradeAt, legEnds, roadById, routePath, syntheticRoutes } from '../src/index.ts';

const world = builtInWorld();

describe('Neutron Valley', () => {
  it('has roads that start and end on their nodes', () => {
    for (const r of world.roads) {
      const a = world.nodes.find((n) => n.id === r.from)!;
      const b = world.nodes.find((n) => n.id === r.to)!;
      expect(r.pts[0]).toMatchObject({ x: a.x, z: a.z, ele: a.ele });
      expect(r.pts.at(-1)).toMatchObject({ x: b.x, z: b.z, ele: b.ele });
      for (let i = 1; i < r.pts.length; i++) {
        const step = Math.hypot(r.pts[i]!.x - r.pts[i - 1]!.x, r.pts[i]!.z - r.pts[i - 1]!.z);
        expect(step).toBeGreaterThan(5);
        expect(step).toBeLessThan(15);
      }
    }
  });

  it('keeps grades rideable', () => {
    for (const r of world.roads)
      for (let i = 3; i < r.pts.length; i++) {
        const run = Math.hypot(r.pts[i]!.x - r.pts[i - 3]!.x, r.pts[i]!.z - r.pts[i - 3]!.z);
        const g = (r.pts[i]!.ele - r.pts[i - 3]!.ele) / run;
        expect(Math.abs(g), `${r.id} at ${i * 10} m`).toBeLessThan(0.13);
      }
  });

  it('keeps roads apart except where they meet', () => {
    const near = 40;
    for (let a = 0; a < world.roads.length; a++)
      for (let b = a + 1; b < world.roads.length; b++) {
        const ra = world.roads[a]!;
        const rb = world.roads[b]!;
        const shared = [ra.from, ra.to].filter((n) => n === rb.from || n === rb.to);
        const nodes = world.nodes.filter((n) => shared.includes(n.id));
        for (let i = 0; i < ra.pts.length; i += 2)
          for (let j = 0; j < rb.pts.length; j += 2) {
            const p = ra.pts[i]!;
            const q = rb.pts[j]!;
            if (Math.hypot(p.x - q.x, p.z - q.z) >= near) continue;
            // Close together is fine only right by a junction they share.
            const byNode = nodes.some((n) => Math.hypot(p.x - n.x, p.z - n.z) < 150);
            expect(byNode, `${ra.id} and ${rb.id} touch at (${Math.round(p.x)}, ${Math.round(p.z)})`).toBe(true);
          }
      }
  });

  it('has courses whose legs join up and come back to the start', () => {
    for (const c of world.courses) {
      for (let i = 0; i < c.legs.length; i++) {
        const here = legEnds(world, c.legs[i]!);
        const next = legEnds(world, c.legs[(i + 1) % c.legs.length]!);
        expect(here.to, `${c.id} leg ${i}`).toBe(next.from);
      }
      expect(legEnds(world, c.legs[0]!).from).toBe('village');
    }
  });

  it('has junctions with three or more ways', () => {
    const junctions = world.nodes.filter((n) => exits(world, n.id).length >= 3);
    expect(junctions.length).toBeGreaterThanOrEqual(5);
  });

  it('turns a course into a looping Route laid out on the ground', () => {
    for (const c of world.courses) {
      const r = courseRoute(world, c);
      const len = c.legs.reduce((a, l) => a + roadById(world, l.road).lengthM, 0);
      expect(r.lengthM).toBeGreaterThan(len - 20);
      expect(r.lengthM).toBeLessThan(len + 20);
      expect(r.loop).toBe(true);
      expect(r.world).toBe(world.id);
      const p = routePath(r);
      expect(p.x[0]).toBeCloseTo(0, 6);
      // It comes back round to the village.
      expect(Math.hypot(p.x.at(-1)!, p.z.at(-1)!)).toBeLessThan(15);
      for (let d = 0; d < r.lengthM; d += 50) expect(Math.abs(gradeAt(r, d))).toBeLessThan(0.13);
    }
  });

  it('lists the courses with the built-in routes', () => {
    const ids = syntheticRoutes().map((r) => r.id);
    expect(ids).toContain('rolling');
    for (const c of world.courses) expect(ids).toContain(c.id);
  });
});
