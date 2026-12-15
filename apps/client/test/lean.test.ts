import { describe, expect, it } from 'vitest';
import { builtInWorld, pathPose, routePath, WorldNav, type Route } from '@neutron/core';
import { bendAt, Lean, MAX_LEAN } from '../src/views/chase/lean.ts';

/** 300 m straight along x, then round a bend of radius r (right for +r), points every 10 m. */
function bend(r: number): Route {
  const points = Array.from({ length: 61 }, (_, k) => {
    const d = k * 10;
    const a = Math.max(0, d - 300) / r;
    return d <= 300 ? { d, ele: 0, x: d, z: 0 } : { d, ele: 0, x: 300 + r * Math.sin(a), z: r * (1 - Math.cos(a)) };
  });
  return { id: 'bend', name: 'Bend', points, spacingM: 10, lengthM: 600, loop: false, geo: false, source: 'synthetic' };
}

/** Ride from `from` to `to` at a steady speed; every frame's lean. */
function ride(route: Route, from: number, to: number, speed: number, lateral: (t: number) => number = () => 0, fps = 60): number[] {
  const l = new Lean();
  const path = routePath(route);
  const out: number[] = [];
  for (let t = 0; from + t * speed <= to; t += 1 / fps) out.push(l.update(route, path, from + t * speed, lateral(t), 1 / fps));
  return out;
}

describe('leaning into bends', () => {
  it('leans to the inside by the angle that balances speed and radius', () => {
    const want = Math.atan(64 / (50 * 9.81));
    expect(ride(bend(50), 200, 450, 8).at(-1)).toBeCloseTo(want, 1);
    expect(ride(bend(-50), 200, 450, 8).at(-1)).toBeCloseTo(-want, 1);
    // Faster leans further.
    expect(ride(bend(50), 200, 450, 11).at(-1)!).toBeGreaterThan(want * 1.5);
  });

  it('stays upright on a straight, and never leans too far', () => {
    expect(Math.max(...ride(bend(50), 50, 250, 10).map(Math.abs))).toBeLessThan(0.01);
    expect(Math.max(...ride(bend(20), 200, 420, 18))).toBeLessThanOrEqual(MAX_LEAN);
  });

  it('eases in and out, at any frame rate', () => {
    for (const fps of [30, 60]) {
      const a = ride(bend(26), 200, 450, 8, undefined, fps);
      for (let i = 1; i < a.length; i++) expect(Math.abs(a[i]! - a[i - 1]!) * fps).toBeLessThan(0.8); // rad/s
    }
    expect(ride(bend(26), 200, 450, 8, undefined, 30).at(-1)).toBeCloseTo(ride(bend(26), 200, 450, 8, undefined, 60).at(-1)!, 1);
  });

  it('tips one way then the other to change lane, and settles upright', () => {
    const a = ride(bend(50), 20, 250, 8, (t) => (t < 5 ? 0 : 1 - Math.exp(-(t - 5) * 3)));
    expect(Math.max(...a)).toBeGreaterThan(0.02);
    expect(Math.min(...a)).toBeLessThan(-0.01);
    expect(Math.max(...a.map(Math.abs))).toBeLessThan(0.13);
    expect(Math.abs(a.at(-1)!)).toBeLessThan(0.01);
  });

  it('points the bike where it is going as it crosses the road', () => {
    const l = new Lean();
    const route = bend(50);
    const path = routePath(route);
    for (let i = 0; i < 120; i++) l.update(route, path, 50 + (i * 10) / 60, -2 + (i * 2) / 60, 1 / 60); // 10 m/s along, 2 m/s right
    expect(l.steer).toBeCloseTo(Math.atan(0.2), 1);
    for (let i = 0; i < 120; i++) l.update(route, path, 70 + (i * 10) / 60, 2, 1 / 60);
    expect(Math.abs(l.steer)).toBeLessThan(0.01);
  });

  it('straightens up when stopped, told to, or after a jump', () => {
    const route = bend(26);
    const path = routePath(route);
    const l = new Lean();
    const go = (d: number, n: number, v: number, upright = false) => {
      for (let i = 0; i < n; i++) l.update(route, path, (d += v / 60), 0, 1 / 60, upright);
      return d;
    };
    let d = go(300, 240, 8);
    expect(l.angle).toBeGreaterThan(0.15);
    go(d, 180, 0);
    expect(l.angle).toBeLessThan(0.01);
    d = go(330, 240, 8);
    go(d, 120, 8, true);
    expect(Math.abs(l.angle)).toBeLessThan(0.01);
    const before = l.angle;
    l.update(route, path, 60, 0, 1 / 60);
    expect(l.angle).toBe(before);
  });

  it('does not take turning round for a bend', () => {
    const nav = WorldNav.free();
    nav.turnRound(1503.7);
    const route = nav.route();
    const path = routePath(route);
    expect(Math.cos(pathPose(route, path, 1500).heading - pathPose(route, path, 1508).heading)).toBeLessThan(-0.9);
    for (let d = 1480; d < 1530; d += 0.5) expect(Math.abs(bendAt(route, path, d))).toBeLessThan(0.03);
  });

  it('leans both ways up the hairpins, without twitching', () => {
    const w = builtInWorld();
    const route = new WorldNav(w, null, [{ road: 'hairpins', reverse: false }]).route();
    const a = ride(route, 100, route.lengthM - 100, 7);
    expect(Math.max(...a)).toBeGreaterThan(0.12);
    expect(Math.min(...a)).toBeLessThan(-0.12);
    for (let i = 1; i < a.length; i++) expect(Math.abs(a[i]! - a[i - 1]!) * 60).toBeLessThan(0.8);
  });
});
