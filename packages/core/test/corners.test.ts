import { describe, expect, it } from 'vitest';
import {
  elevationAt,
  exits,
  groundAt,
  homeWorld,
  JUNCTION_NOTICE_M,
  legEnds,
  legPoints,
  legsRoute,
  type Leg,
  longestCut,
  normalisePlace,
  pathPose,
  roadById,
  type Route,
  routePath,
  WorldNav,
  worldShops,
} from '../src/index.ts';

const world = homeWorld();
const length = (l: Leg) => roadById(world, l.road).lengthM;
/** The same as it's drawn: a few metres less on the hairpins. */
const drawnLength = (l: Leg) => legPoints(world, l).reduce((m, p, i, all) => (i ? m + Math.hypot(p.x - all[i - 1]!.x, p.z - all[i - 1]!.z) : 0), 0);
/** Riding along these roads, from the start of the first. */
const riding = (legs: Leg[]) => {
  const nav = new WorldNav(world, null, legs);
  nav.update(0);
  return nav;
};
const isLane = (l: Leg) => !!roadById(world, l.road).shop;

/** Every way through every junction, both ways round: the road in, and the road out. */
const waysThrough = world.nodes.flatMap((n) => {
  const out = exits(world, n.id);
  return out.flatMap((a) => out.filter((b) => b.road !== a.road).map((b): [Leg, Leg] => [{ road: a.road, reverse: !a.reverse }, b]));
});
const name = ([a, b]: [Leg, Leg]) => `${a.road} to ${b.road}`;

/** How fast the rider is drawn for how fast they ride, over the 10 m from d. */
function drawnSpeed(r: Route, path: ReturnType<typeof routePath>, d: number): number {
  let m = 0;
  let a = pathPose(r, path, d);
  for (let x = 0.5; x <= 10; x += 0.5) {
    const b = pathPose(r, path, d + x);
    m += Math.hypot(b.x - a.x, b.z - a.z);
    a = b;
  }
  return m / 10;
}

describe('riding through a junction', () => {
  it('covers every way through', () => expect(waysThrough.length).toBeGreaterThan(100));

  it('draws the rider at close to their own speed, all the way round and after', () => {
    for (const w of waysThrough) {
      if (isLane(w[1])) continue; // below
      const r = legsRoute(world, w, 't', 't', false);
      const path = routePath(r);
      const node = length(w[0]);
      for (let d = Math.max(0, node - 200); d < Math.min(r.lengthM - 10, node + 1800); d += 5) {
        const v = drawnSpeed(r, path, d);
        expect(v, `${name(w)}, ${Math.round(d - node)} m past`).toBeGreaterThan(0.84);
        expect(v, `${name(w)}, ${Math.round(d - node)} m past`).toBeLessThan(1.08);
      }
    }
  });

  it("is back in place by a shop's door, so the bike stops outside it", () => {
    for (const s of worldShops(world))
      for (const w of waysThrough.filter((x) => x[1].road === s.road)) {
        const r = legsRoute(world, w, 't', 't', false);
        const path = routePath(r);
        const lane = roadById(world, s.road);
        const door = pathPose(r, path, length(w[0]) + s.atM);
        const node = world.nodes.find((n) => n.id === s.near)!;
        // The lane is straight: the door is atM along it.
        expect(Math.hypot(door.x - node.x, door.z - node.z), name(w)).toBeCloseTo(s.atM, 0);
        expect(lane.lengthM).toBeGreaterThan(s.atM);
        for (let d = length(w[0]) - 100; d < length(w[0]) + s.atM - 10; d += 5) expect(drawnSpeed(r, path, d), name(w)).toBeGreaterThan(0.65);
      }
  });

  it('is back in place before the next corner', () => {
    for (const w of waysThrough) {
      const r = legsRoute(world, w, 't', 't', false);
      const s = length(w[1]) - Math.max(45, longestCut(world, w[1]));
      if (isLane(w[1])) continue;
      const at = pathPose(r, routePath(r), drawnLength(w[0]) + s);
      const alone = legsRoute(world, [w[1]], 't', 't', false);
      const want = pathPose(alone, routePath(alone), s);
      expect(Math.hypot(at.x - want.x, at.z - want.z), name(w)).toBeLessThan(1);
    }
  });

  it('leaves the hills the trainer follows as they are', () => {
    for (const w of waysThrough) {
      const r = legsRoute(world, w, 't', 't', false);
      const [a, b] = w.map((l) => legsRoute(world, [l], 't', 't', false)) as [Route, Route];
      const node = length(w[0]);
      for (let d = Math.max(0, node - 150); d < node - 10; d += 20) expect(Math.abs(elevationAt(r, d) - elevationAt(a, d)), name(w)).toBeLessThan(0.1);
      for (let d = node + 10; d < Math.min(r.lengthM - 10, node + 300); d += 20) expect(Math.abs(elevationAt(r, d) - elevationAt(b, d - node)), name(w)).toBeLessThan(0.3);
      // Clear of the corner, the ground is where the road says.
      expect(groundAt(r, node - 100)).toBeCloseTo(elevationAt(r, node - 100), 2);
    }
  });
});

describe('choosing at a junction', () => {
  const at = (nav: WorldNav, d: number) => pathPose(nav.route(), routePath(nav.route()), d);

  it("doesn't move the rider, up to where the choice closes", () => {
    let tried = 0;
    for (const n of world.nodes) {
      const ways = exits(world, n.id);
      if (ways.length < 3) continue;
      for (const w of ways) {
        const into: Leg = { road: w.road, reverse: !w.reverse };
        if (isLane(into)) continue;
        const nav = riding([into]);
        const node = length(into);
        let last = -1;
        for (let d = Math.max(0, node - JUNCTION_NOTICE_M); d < node; d += 1) if (nav.junction(d)) last = d;
        expect(last, into.road).toBeGreaterThan(node - 95);
        const before = at(nav, last);
        const { options, choice } = nav.junction(last)!;
        for (let i = 0; i < options.length; i++) {
          if (i === choice) continue;
          nav.pick(last, i);
          const p = at(nav, last);
          expect(Math.hypot(p.x - before.x, p.z - before.z), `${into.road}, then ${options[i]!.road}`).toBeLessThan(0.3);
          tried++;
        }
        // Then it stays as it is.
        expect(nav.pick(last + 1.5, choice)).toBe(false);
      }
    }
    expect(tried).toBeGreaterThan(20);
  });

  it('leaves the choice open to a rider set down near the end of a road', () => {
    for (const [into] of waysThrough) {
      const p = normalisePlace({ v: 2, world: world.id, leg: into, alongM: length(into), at: 0 })!;
      const nav = WorldNav.free(p, null, world);
      if (exits(world, legEnds(world, into).to).length >= 3) expect(nav.junction(5), into.road).not.toBeNull();
    }
  });
});

describe('turning round after a junction', () => {
  const at = (nav: WorldNav, d: number) => pathPose(nav.route(), routePath(nav.route()), d);

  it('neither jumps nor rushes, wherever it is allowed', () => {
    let turned = 0;
    for (const w of waysThrough) {
      if (isLane(w[0]) || isLane(w[1])) continue;
      const node = length(w[0]);
      const fresh = () => riding([...w]);
      const soonest = [...Array(120).keys()].map((k) => node + 10 * k + 3.3).find((d) => fresh().canTurn(d) === 'ok');
      if (soonest == null) continue; // a short road between two junctions
      for (const d of [soonest, soonest + 100]) {
        const nav = fresh();
        const before = at(nav, d);
        if (!nav.turnRound(d)) continue;
        turned++;
        const after = at(nav, d + 0.1);
        expect(Math.hypot(before.x - after.x, before.z - after.z), name(w)).toBeLessThan(0.6);
        const r = nav.route();
        const path = routePath(r);
        // Up to where the corner begins again.
        const alongM = d - node;
        const till = d + alongM - Math.max(45, longestCut(world, { road: w[1].road, reverse: !w[1].reverse }));
        for (let x = d + 25; x < till - 10; x += 10) {
          expect(drawnSpeed(r, path, x), `${name(w)}, ${Math.round(x - d)} m after turning`).toBeLessThan(1.45);
          expect(drawnSpeed(r, path, x), name(w)).toBeGreaterThan(0.84);
        }
      }
    }
    expect(turned).toBeGreaterThan(50);
  });
});
