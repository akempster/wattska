import { describe, expect, it } from 'vitest';
import {
  SHOP_LANE_M,
  homeWorld,
  earnings,
  ExploredGrid,
  explorationView,
  firstReward,
  isRoadOpen,
  lockableRoads,
  missingRoads,
  newExploration,
  normaliseExploration,
  riddenRoads,
  RideEarner,
  RideEngine,
  computeStats,
  DEFAULT_PROFILE,
  freeRideRoute,
  RoadAccess,
  roadById,
  roadPrice,
  startingView,
  WorldNav,
  type ExplorationView,
} from '../src/index.ts';

const w = homeWorld();
const START_COURSE = w.startCourse;
const withBalance = (balance: number, unlocked: string[] = []): ExplorationView => ({ ...startingView(w), balance, earned: balance, unlocked });
const lengthOf = (id: string) => w.courses.find((c) => c.id === id)!.legs.reduce((a, l) => a + roadById(w, l.road).lengthM, 0);
const lap = (id: string, courseId: string, startedAt: number, part = 1) => {
  const m = Math.round(lengthOf(courseId) * part);
  return { id, startedAt, distanceM: m, ascentM: 100, sections: [{ courseId, fromM: 0, toM: m, courseFromM: 0 }] };
};

describe('what is open', () => {
  it('starts with one course, both ways, and the ring road', () => {
    const v = startingView(w);
    expect(w.courses.filter((c) => !missingRoads(w, v, c.id).length).map((c) => c.id)).toEqual([START_COURSE, `${START_COURSE}-reverse`]);
    for (const r of w.roads.filter((x) => x.ringOf)) expect(isRoadOpen(w, v, r.id)).toBe(true);
    expect(lockableRoads(w)).toHaveLength(9);
  });

  it('opens a road with its piece inside the ring, and a course once all its roads are', () => {
    const v = { openAll: false, unlocked: ['high-street', 'orchard-road'] };
    expect(isRoadOpen(w, v, 'high-street-end')).toBe(true);
    expect(missingRoads(w, v, 'valley-orchard-2')).toEqual(['mill-lane']);
    v.unlocked.push('mill-lane');
    expect(missingRoads(w, v, 'valley-orchard-2')).toEqual([]);
    expect(missingRoads(w, { openAll: true, unlocked: [] }, 'valley-grand-2')).toEqual([]);
  });

  it('makes each road dearer than the last', () => {
    for (const r of lockableRoads(w)) expect(roadPrice(w, r, 3)).toBeGreaterThan(roadPrice(w, r, 0));
    expect(roadPrice(w, 'hairpins', 0)).toBeGreaterThan(2 * roadPrice(w, 'mill-lane', 0));
  });

  it('reads back saved state, dropping what makes no sense', () => {
    const s = { ...newExploration(5), unlocked: [{ road: 'mill-lane', cost: 80, at: 9 }] };
    expect(normaliseExploration(JSON.parse(JSON.stringify(s)), [w])).toEqual(s);
    expect(normaliseExploration({ ...s, unlocked: [...s.unlocked, ...s.unlocked, { road: 'nowhere', cost: 1, at: 1 }, null] }, [w])).toEqual(s);
    expect(normaliseExploration(null, [w])).toBeNull();
  });
});

describe('earning', () => {
  it('pays for the first time round each way, then only a little', () => {
    const e = earnings([w], [lap('c', START_COURSE, 30), lap('a', START_COURSE, 10), lap('b', `${START_COURSE}-reverse`, 20), lap('old', START_COURSE, 1)], 5);
    expect(e.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(e[0]!.total).toBe(e[0]!.ride + firstReward(w, w.courses.find((c) => c.id === START_COURSE)!));
    expect(e[1]!.firsts[0]!.amount).toBeLessThan(e[0]!.firsts[0]!.amount);
    expect(e[2]!.firsts).toEqual([]);
    expect(e[2]!.total).toBeGreaterThan(0);
  });

  it('needs the whole course in one go', () => {
    expect(earnings([w], [lap('a', START_COURSE, 10, 0.9)], 0)[0]!.firsts).toEqual([]);
  });

  it('counts a lap with a stop at a bike shop on the way as one go, but not two pieces of different laps', () => {
    const L = lengthOf(START_COURSE);
    const detour = 2 * SHOP_LANE_M - 24;
    const split = (gap: number, courseGap = 0) => ({
      id: 'a',
      startedAt: 10,
      distanceM: L + gap,
      ascentM: 100,
      sections: [
        { courseId: START_COURSE, fromM: 0, toM: 3000, courseFromM: 0 },
        { courseId: START_COURSE, fromM: 3000 + gap, toM: L + gap, courseFromM: 3000 + courseGap },
      ],
    });
    expect(earnings([w], [split(detour)], 0)[0]!.firsts).toHaveLength(1);
    expect(earnings([w], [split(5000)], 0)[0]!.firsts).toEqual([]);
    expect(earnings([w], [split(detour, 500)], 0)[0]!.firsts).toEqual([]);
  });

  it('leaves the shop lanes out of what there is to explore', () => {
    const r = riddenRoads(w, []);
    const lanes = w.roads.filter((x) => x.shop);
    expect(lanes).toHaveLength(3);
    expect(r.totalM).toBeCloseTo(w.roads.reduce((a, x) => a + x.lengthM, 0) - lanes.reduce((a, x) => a + x.lengthM, 0), 3);
  });

  it('buys the first road after a ride round the first course', () => {
    const [e] = earnings([w], [lap('a', START_COURSE, 10)], 0);
    expect(e!.total).toBeGreaterThan(Math.min(...lockableRoads(w).map((r) => roadPrice(w, r, 0))));
  });

  it('lists the courses already paid a first time round for', () => {
    const e = explorationView([w], newExploration(0), [lap('a', START_COURSE, 10), lap('b', START_COURSE, 20)], []);
    expect(e.done).toEqual([START_COURSE]);
  });

  it('still pays for rides of a course from before its line moved to the gate, and counts them for the new one', () => {
    const old = w.retired!.find((c) => c.replacedBy === START_COURSE)!;
    expect(old.id).toBe('valley-beeches');
    const oldLen = old.legs.reduce((a, l) => a + roadById(w, l.road).lengthM, 0);
    const oldLap = { id: 'a', startedAt: 10, distanceM: Math.round(oldLen), ascentM: 100, sections: [{ courseId: old.id, fromM: 0, toM: Math.round(oldLen), courseFromM: 0 }] };
    // What it earned then, it earns now: the same reward for the same course.
    const [e] = earnings([w], [oldLap], 0);
    expect(e!.firsts).toEqual([{ course: old.id, name: old.name, amount: firstReward(w, old) }]);
    // …and the course that replaced it isn't paid again.
    const each = earnings([w], [oldLap, lap('b', START_COURSE, 20)], 0);
    expect(each[1]!.firsts).toEqual([]);
    const v = explorationView([w], newExploration(0), [oldLap], [{ ...oldLap, routeId: old.id }]);
    expect(v.done).toEqual([old.id, START_COURSE]);
    expect(new RideEarner(w, v.done).update({ sections: lap('c', START_COURSE, 30).sections, distanceM: lengthOf(START_COURSE), ascentM: 0, leg: 0, laps: 1 })?.firsts ?? []).toEqual([]);
    // Its roads still count as ridden, inside the village too.
    expect(Object.keys(v.ridden.roads)).toEqual(expect.arrayContaining(['old-drove-end', 'old-drove', 'beech-hill', 'willow-lane', 'willow-lane-end']));
  });

  it('never goes below nothing when a ride is deleted', () => {
    const s = { ...newExploration(0), unlocked: [{ road: 'mill-lane', cost: 80, at: 9 }] };
    expect(explorationView([w], s, [], [])).toMatchObject({ balance: 0, spent: 80, unlocked: ['mill-lane'] });
  });
});

describe('earning during a ride', () => {
  const len = lengthOf(START_COURSE);
  const at = (d: number, laps = 0, ascentM = d / 50, leg = 0) => ({ sections: [{ courseId: START_COURSE, fromM: 0, toM: d, courseFromM: 0 }], distanceM: d, ascentM, leg, laps });

  it('pays a first time round as the lap ends, and the little every ride earns at each lap', () => {
    const e = new RideEarner(w, []);
    for (let d = 0; d < len * 0.98; d += 500) expect(e.update(at(d))).toBeNull();
    const first = e.update(at(len * 0.995))!;
    expect(first.firsts.map((f) => f.course)).toEqual([START_COURSE]);
    expect(first.firsts[0]!.amount).toBe(firstReward(w, w.courses.find((c) => c.id === START_COURSE)!));
    expect(first.ride).toBeGreaterThan(0);
    // Not paid twice; the next lap only earns the little.
    expect(e.update(at(len + 10, 1))!.firsts).toEqual([]);
    expect(e.update(at(len * 1.5, 1))).toBeNull();
    const second = e.update(at(len * 2, 2))!;
    expect(second.firsts).toEqual([]);
    expect(second.ride).toBeGreaterThan(5);
    // Never more than the saved ride will earn.
    const saved = earnings([w], [{ id: 'r', startedAt: 1, distanceM: len * 2, ascentM: (len * 2) / 50, sections: at(len * 2).sections }], 0)[0]!;
    expect(e.total).toBeLessThanOrEqual(saved.total);
    expect(saved.total - e.total).toBeLessThanOrEqual(1);
  });

  it('pays nothing again for a course already done, and credits the ride at a junction', () => {
    const e = new RideEarner(w, [START_COURSE, `${START_COURSE}-reverse`]);
    expect(e.update(at(len))).toBeNull(); // no lap, no junction: nothing yet
    expect(e.update(at(len + 300, 0, len / 50, 1))).toMatchObject({ firsts: [] });
    expect(e.total).toBeGreaterThan(0);
  });

  it('pays at every junction of a ride that stays on one course, and comes to what the saved ride earns', () => {
    const course = w.courses.find((c) => c.id === 'valley-grand-2-reverse')!;
    const nav = new WorldNav(w, course);
    const all = w.courses.map((c) => c.id);
    const e = new RideEarner(w, all);
    const paid: number[] = [];
    const upTo = lengthOf(course.id) * 0.95;
    const now = (d: number) => ({ sections: nav.sections(d), distanceM: d, ascentM: d / 100, leg: nav.legAt(d), laps: 0 });
    for (let d = 0; d < upTo; d += 50) {
      nav.update(d);
      if (e.update(now(d))) paid.push(d);
    }
    // One course all the way, so one section, and still paid within a step or two of each junction.
    expect(nav.sections(upTo).filter((s) => s.courseId === course.id)).toHaveLength(1);
    const junctions = nav.legList.map((l) => l.startD).filter((d) => d > 1000 && d < upTo);
    expect(junctions.length).toBeGreaterThan(5);
    for (const j of junctions.filter((d, i) => d - (junctions[i - 1] ?? 0) > 1000)) expect(paid.some((d) => d >= j && d <= j + 50), `at ${Math.round(j)} m`).toBe(true);
    // Never more than the saved ride is paid, and short only by the last stretch.
    const saved = earnings([w], [{ id: 'r', startedAt: 1, distanceM: upTo, ascentM: upTo / 100 }], 0)[0]!;
    expect(e.total).toBeLessThanOrEqual(saved.total);
    expect(saved.total - e.total).toBeLessThanOrEqual(Math.ceil(((upTo - junctions.at(-1)!) / 1000) * 2.4) + 1);
  });

  it('lets Gels earned on the ride buy a road on it, picked by tapping', () => {
    const toWillows = { v: 2 as const, world: w.id, leg: { road: 'willow-lane', reverse: true }, alongM: 3000, at: 0 };
    const access = new RoadAccess(w, withBalance(0));
    const n = WorldNav.free(toWillows, access);
    const coast = () => n.junction(700)!.options.findIndex((o) => o.leg.road === 'coast-road');
    expect(n.pick(700, coast())).toBe(false);
    access.earn(roadPrice(w, 'coast-road', 0));
    expect(n.junction(700)!.options[coast()]!.locked).toMatchObject({ afford: true });
    expect(n.pick(700, coast())).toBe(true);
    expect(n.legList[1]!.road).toBe('coast-road');
    expect(n.pick(700, coast())).toBe(false); // already picked
  });

  it('counts the climbing as the saved ride will', () => {
    const eng = new RideEngine({ route: freeRideRoute(homeWorld()), profile: DEFAULT_PROFILE, nav: WorldNav.free(), test: 'sim' });
    eng.start(0);
    for (let t = 1; t <= 900; t++) {
      eng.pushTelemetry({ powerW: 250, cadenceRpm: 90 }, t * 1000);
      eng.tick(t * 1000);
    }
    const r = eng.finish(901_000);
    const stats = computeStats(r.samples, 0, 901_000);
    expect(eng.ascentM).toBeGreaterThan(5);
    expect(Math.abs(eng.ascentM - stats.ascentM)).toBeLessThan(1);
  });
});

describe('riding with locked roads', () => {
  // Down Willow lane to Willows, where the coast road is locked and Beech hill open.
  const toWillows = { v: 2 as const, world: w.id, leg: { road: 'willow-lane', reverse: true }, alongM: 3000, at: 0 };
  const start = (balance: number, unlocked: string[] = []) => WorldNav.free(toWillows, new RoadAccess(w, withBalance(balance, unlocked)));
  const roads = (n: WorldNav) => n.legList.map((l) => l.road);

  it('never plans onto a locked road, and passes over one that costs too much', () => {
    const n = start(0);
    expect(roads(n).slice(0, 2)).toEqual(['willow-lane', 'beech-hill']);
    const j = n.junction(700)!;
    expect(j.options.find((o) => o.leg.road === 'coast-road')!.locked).toMatchObject({ afford: false });
    expect(n.choose(700, -1) || n.choose(700, 1)).toBe(false);
    expect(n.snapshot(700).locked).toContain('coast-road');
  });

  it('buys a road as it is entered, not when it is picked', () => {
    const n = start(1000);
    expect(n.choose(700, -1) || n.choose(700, 1)).toBe(true);
    expect(roads(n)[1]).toBe('coast-road');
    expect(n.snapshot(700).locked).not.toContain('coast-road'); // the barrier opens ahead
    n.update(900);
    expect(n.unlocks).toEqual([]);
    n.update(940);
    expect(n.unlocks).toEqual([{ road: 'coast-road', price: roadPrice(w, 'coast-road', 0) }]);
    n.update(950);
    expect(n.unlocks).toHaveLength(1);
  });

  it('opens both sides of the ring road when a road is picked', () => {
    const toVillage = { ...toWillows, leg: { road: 'willow-lane-end', reverse: false }, alongM: 100 };
    const n = WorldNav.free(toVillage, new RoadAccess(w, withBalance(90)));
    expect(n.choose(0, 1)).toBe(true); // over High street, which costs too much
    expect(roads(n).slice(1, 3)).toEqual(['mill-lane-end', 'mill-lane']);
    expect(n.snapshot(0).locked).not.toContain('mill-lane');
    expect(n.junction(0)!.options.find((o) => o.leg.road === 'mill-lane-end')!.locked).toMatchObject({ afford: true });
    n.update(200);
    expect(n.unlocks).toHaveLength(1);
  });

  it('turns round where every way on is locked', () => {
    // Along the coast road to the harbour: the estuary road is the only way on.
    const len = roadById(w, 'coast-road').lengthM;
    const toHarbour = { ...toWillows, leg: { road: 'coast-road', reverse: !(roadById(w, 'coast-road').to === 'harbour') }, alongM: Math.round(len - 600) };
    const n = WorldNav.free(toHarbour, new RoadAccess(w, withBalance(1000, ['coast-road'])));
    const [a, b] = n.legList;
    expect(b!.road).toBe('coast-road');
    expect(b!.reverse).toBe(!a!.reverse);
    const j = n.junction(400)!;
    expect(j.options.at(-1)).toMatchObject({ turnBack: true });
    expect(j.choice).toBe(j.options.length - 1);
    expect(n.route().turns).toHaveLength(1);
    // The way on can still be bought, and changed back.
    expect(n.pick(400, j.options.findIndex((o) => o.leg.road === 'estuary-road'))).toBe(true);
    expect(roads(n)[1]).toBe('estuary-road');
    expect(n.route().turns ?? []).toHaveLength(0);
    expect(n.pick(400, j.options.length - 1)).toBe(true);
    expect(roads(n)[1]).toBe('coast-road');
    // The shop's lane is a way too, always open, but never the one taken by itself.
    expect(j.options.find((o) => o.shop)).toMatchObject({ road: 'Harbour Wheels' });
    expect(j.options.find((o) => o.shop)!.locked).toBeUndefined();
    n.update(700);
    expect(n.unlocks).toEqual([]);
  });

  it('lets a test ride open anything, and everything stays open without access rules', () => {
    const free = WorldNav.free(toWillows, new RoadAccess(w, withBalance(0), true));
    expect(free.choose(700, -1) || free.choose(700, 1)).toBe(true);
    expect(WorldNav.free(toWillows).snapshot(700).locked).toBeUndefined();
  });

  it('rides the engine round and round on open roads only', () => {
    const access = new RoadAccess(w, withBalance(0));
    const eng = new RideEngine({ route: freeRideRoute(homeWorld()), profile: DEFAULT_PROFILE, nav: WorldNav.free({ ...toWillows, alongM: 0 }, access), test: 'sim' });
    eng.start(0);
    for (let d = 0; d < 60_000; d += 200) eng.seek(d);
    for (const l of eng.nav!.legList) expect(access.isOpen(l.road), l.road).toBe(true);
  });
});

describe('explored grid', () => {
  it('is clear round ridden roads and misty elsewhere, and clears as you ride', () => {
    const g = new ExploredGrid(w, riddenRoads(w, [lap('a', START_COURSE, 1)]));
    const mid = (road: string) => {
      const p = roadById(w, road).pts;
      return p[Math.floor(p.length / 2)]!;
    };
    expect(g.seen(mid('beech-hill').x, mid('beech-hill').z)).toBe(1);
    const far = mid('hairpins');
    expect(g.seen(far.x, far.z)).toBe(0);
    const before = g.version;
    g.rideTo(50, () => far);
    expect(g.seen(far.x, far.z)).toBe(1);
    expect(g.version).toBeGreaterThan(before);
  });

  it('clears the whole of a course ridden all the way round, not just along its roads', () => {
    const ridden = riddenRoads(w, [lap('a', START_COURSE, 1)]);
    const pts = w.courses.find((c) => c.id === START_COURSE)!.legs.flatMap((l) => roadById(w, l.road).pts);
    // The middle of the loop, well away from its roads.
    const mid = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, z: pts.reduce((a, p) => a + p.z, 0) / pts.length };
    const nearest = Math.min(...pts.map((p) => Math.hypot(p.x - mid.x, p.z - mid.z)));
    expect(nearest).toBeGreaterThan(800);
    expect(new ExploredGrid(w, ridden).seen(mid.x, mid.z)).toBeLessThan(1);
    const done = new ExploredGrid(w, ridden, [START_COURSE]);
    expect(done.seen(mid.x, mid.z)).toBe(1);
    // Other courses' country stays misty.
    const far = roadById(w, 'hairpins').pts;
    const hp = far[Math.floor(far.length / 2)]!;
    expect(done.seen(hp.x, hp.z)).toBe(0);
    // A first time round during a ride clears it there and then.
    const g = new ExploredGrid(w, ridden);
    const before = g.version;
    g.clearCourse(w, START_COURSE);
    expect(g.seen(mid.x, mid.z)).toBe(1);
    expect(g.version).toBeGreaterThan(before);
  });
});
