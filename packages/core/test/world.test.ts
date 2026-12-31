import { describe, expect, it } from 'vitest';
import { homeWorld, courseRoute, exits, gradeAt, junctionCurves, legEnds, roadById, routePath } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const world = homeWorld();

describe('Wattska Valley', () => {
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
      // From the gate it leaves the village by.
      expect(world.nodes.find((n) => n.id === legEnds(world, c.legs[0]!).from)!.gateTo, c.id).toBe('village');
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
      // It starts at its gate and comes back round to it.
      const gate = world.nodes.find((n) => n.id === legEnds(world, c.legs[0]!).from)!;
      expect(Math.hypot(p.x[0]! - gate.x, p.z[0]! - gate.z)).toBeLessThan(1);
      expect(Math.hypot(p.x.at(-1)! - gate.x, p.z.at(-1)! - gate.z)).toBeLessThan(15);
      for (let d = 0; d < r.lengthM; d += 50) expect(Math.abs(gradeAt(r, d))).toBeLessThan(0.13);
    }
  });

  it('rounds the corners at junctions without changing distances', () => {
    for (const c of world.courses) {
      const r = courseRoute(world, c);
      const p = routePath(r);
      // Turning per 10 m step: no sharp corners anywhere (the raw roads turn up to ~150° at a node).
      let worst = 0;
      for (let i = 1; i < p.x.length - 1; i++) {
        const h1 = Math.atan2(p.z[i]! - p.z[i - 1]!, p.x[i]! - p.x[i - 1]!);
        const h2 = Math.atan2(p.z[i + 1]! - p.z[i]!, p.x[i + 1]! - p.x[i]!);
        worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))));
      }
      // 10 m steps on an 18 m radius turn ~0.55 rad each, and more where roads nearly double back (11 m); the raw corners turn up to ~2.6.
      expect(worst).toBeLessThan(1);
      // Every leg still ends where the leg lengths say: at a junction, or on its curve.
      let d = 0;
      for (const l of c.legs.slice(0, -1)) {
        d += roadById(world, l.road).lengthM;
        const i = Math.round(d / r.spacingM);
        const node = world.nodes.find((n) => n.id === legEnds(world, l).to)!;
        // Sharp turns cut the corner widely (up to 80 m of road each side), and leave the rider ahead of their place for a while.
        expect(Math.hypot(p.x[i]! - node.x, p.z[i]! - node.z)).toBeLessThan(130);
      }
    }
  });

  it('draws a curve for every way through every junction', () => {
    const curves = junctionCurves(world);
    const pairs = world.nodes.reduce((a, n) => {
      const k = exits(world, n.id).length;
      return a + (k * (k - 1)) / 2;
    }, 0);
    expect(curves.length).toBeGreaterThan(pairs / 2);
    expect(curves.length).toBeLessThanOrEqual(pairs);
    for (const c of curves) expect(c.pts.length).toBeGreaterThan(2);
  });

  it('lists the courses with the built-in routes', () => {
    const ids = allRoutes().map((r) => r.id);
    for (const c of world.courses) expect(ids).toContain(c.id);
  });
});
