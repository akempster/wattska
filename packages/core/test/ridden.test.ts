import { describe, expect, it } from 'vitest';
import { builtInWorld, encodeSections, parseSections, riddenRoads, roadById, WorldNav } from '../src/index.ts';

const world = builtInWorld();
const course = (id: string) => world.courses.find((c) => c.id === id)!;
const len = (road: string) => roadById(world, road).lengthM;
/** A ride saved the way the app does it: its sections through the upload format. */
const saved = (nav: WorldNav, distanceM: number) => {
  nav.update(distanceM);
  return { routeId: nav.course?.id, sections: parseSections(encodeSections(nav.sections(distanceM))), distanceM };
};

describe('roads ridden', () => {
  it('has none without rides, and knows how much there is', () => {
    const r = riddenRoads(world, []);
    expect(r.roads).toEqual({});
    expect(r.riddenM).toBe(0);
    expect(r.totalM).toBeGreaterThan(50_000);
  });

  it('marks each road of a course, whichever way it was ridden', () => {
    for (const id of ['valley-beeches', 'valley-beeches-reverse']) {
      const around = course(id).legs.reduce((a, l) => a + len(l.road), 0);
      const r = riddenRoads(world, [saved(new WorldNav(world, course(id)), around)]);
      expect(Object.keys(r.roads).sort()).toEqual(['beech-hill', 'old-drove', 'old-drove-end', 'willow-lane', 'willow-lane-end']);
      for (const [road, s] of Object.entries(r.roads)) expect(s, road).toEqual([[0, len(road)]]);
      expect(r.riddenM).toBeCloseTo(around, 3);
    }
  });

  it('marks part of a road, from the right end, and joins parts up', () => {
    const at = (reverse: boolean) => WorldNav.free({ v: 2, world: world.id, leg: { road: 'coast-road', reverse }, alongM: 1000, at: 1 });
    const there = saved(at(false), 800);
    const back = saved(at(true), 800);
    const L = len('coast-road');
    const [from, to] = riddenRoads(world, [there]).roads['coast-road']![0]!;
    expect(Math.abs(from - 1000)).toBeLessThan(1);
    expect(Math.abs(to - 1800)).toBeLessThan(1);
    const b = riddenRoads(world, [back]).roads['coast-road']!;
    expect(b[0]![0]).toBeCloseTo(L - 1800, 0);
    expect(b[0]![1]).toBeCloseTo(L - 1000, 0);
    expect(riddenRoads(world, [there, back]).roads['coast-road']).toHaveLength(2);
    // Ridden twice counts once.
    expect(riddenRoads(world, [there, there]).riddenM).toBeCloseTo(800, 0);
  });

  it('counts the ring road, and a ride that turned round', () => {
    const ring = world.roads.filter((r) => r.ringOf);
    const nav = new WorldNav(world, null, ring.map((r) => ({ road: r.id, reverse: false })));
    const around = ring.reduce((a, r) => a + r.lengthM, 0);
    const r = riddenRoads(world, [saved(nav, around)]);
    expect(Object.keys(r.roads).sort()).toEqual(ring.map((x) => x.id).sort());
    const turned = new WorldNav(world, course('valley-river'));
    turned.turnRound(1500);
    const t = riddenRoads(world, [saved(turned, 2500)]);
    expect(Object.keys(t.roads).sort()).toEqual(['mill-lane', 'mill-lane-end']);
    expect(t.riddenM).toBeCloseTo(1500, -1);
  });

  it('takes an old ride without sections to have kept to its course, and ignores other routes', () => {
    const r = riddenRoads(world, [{ routeId: 'valley-river', distanceM: 3000 }, { routeId: 'my-gpx', distanceM: 9000 }, { distanceM: 100 }]);
    expect(r.riddenM).toBeCloseTo(3000, 0);
  });

  it('never offers the ring road as a course', () => {
    for (const t of world.tracks) expect(world.courses.some((c) => c.id === t.id)).toBe(false);
  });
});
