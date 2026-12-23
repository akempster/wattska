import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addWorld,
  courseDirection,
  currentRouteId,
  DEFAULT_PROFILE,
  describePlace,
  earnings,
  ExploredGrid,
  explorationView,
  freeRideId,
  homeWorld,
  isFreeRide,
  isReversed,
  lockableRoads,
  missingRoads,
  navRoute,
  newExploration,
  normaliseExploration,
  normalisePlace,
  RideEngine,
  riddenIn,
  RoadAccess,
  roadPrice,
  shopPlace,
  startingView,
  syntheticRoutes,
  turnedRound,
  worldById,
  WorldNav,
  worldOfRoad,
  worldOfRoute,
  worldScenery,
  worldShops,
} from '../src/index.ts';
import { tinyWorld } from './tinyWorld.ts';

const home = homeWorld();
const tiny = tinyWorld();
let remove: () => void;
beforeAll(() => {
  remove = addWorld(tiny);
});
afterAll(() => remove());

const loopM = 3600; // north 1200, side 900, across 1500
const lap = { id: 'a', startedAt: 10, distanceM: loopM, ascentM: 30, sections: [{ courseId: 'tiny-loop', fromM: 0, toM: loopM, courseFromM: 0 }] };

describe('a second world', () => {
  it('is found by its id, its roads and its routes, and home stays home', () => {
    expect(homeWorld()).toBe(home);
    expect(worldById('tiny-world')).toBe(tiny);
    expect([worldById(undefined), worldById('elsewhere'), worldOfRoad('elsewhere'), worldOfRoute('r-0123456789ab')]).toEqual([null, null, null, null]);
    expect(worldOfRoad('tiny-west')).toBe(tiny);
    expect(worldOfRoad('mill-lane')).toBe(home);
    expect(worldOfRoute('tiny-loop-reverse')).toBe(tiny);
    expect(worldOfRoute(freeRideId(tiny))).toBe(tiny);
    expect(worldOfRoute(home.startCourse)).toBe(home);
  });

  it('is refused if it shares an id with another', () => {
    expect(() => addWorld({ ...tinyWorld(), id: 'other' })).toThrow('is taken');
  });

  it('offers its courses both ways and a free ride, after the home ones', () => {
    const ids = syntheticRoutes().map((r) => r.id);
    expect(ids.slice(-5)).toEqual(['tiny-loop', 'tiny-block', 'tiny-loop-reverse', 'tiny-block-reverse', 'free-tiny-world']);
    expect(ids[0]).toBe(home.courses[0]!.id);
    expect(syntheticRoutes().find((r) => r.id === 'tiny-loop')).toMatchObject({ world: 'tiny-world', lengthM: loopM });
    expect(isFreeRide('free-tiny-world')).toBe(true);
    expect(isReversed('tiny-loop-reverse')).toBe(true);
    expect(courseDirection('tiny-loop', true)).toBe('tiny-loop-reverse');
    expect(currentRouteId('tiny-loop')).toBe('tiny-loop');
    expect(worldScenery(tiny)).toBeNull();
  });

  it('is ridden round a course, with its junctions, sections and way ahead on another screen', () => {
    const route = syntheticRoutes().find((r) => r.id === 'tiny-loop')!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, test: 'sim' });
    let now = 1_000_000;
    eng.start(now);
    const ride = (s: number) => {
      for (let i = 0; i < s * 10; i++) {
        now += 100;
        eng.pushTelemetry({ powerW: 200 }, now);
        eng.tick(now);
      }
    };
    ride(20);
    eng.seek(1100);
    ride(1);
    const sn = eng.snapshot(now);
    expect(sn.nav).toMatchObject({ world: 'tiny-world', courseId: 'tiny-loop', onCourse: true });
    expect(navRoute(sn.nav!)!.lengthM).toBe(eng.nav!.route().lengthM);
    ride(30);
    const rec = eng.finish(now);
    expect(rec.sections).toMatchObject([{ courseId: 'tiny-loop', fromM: 0, courseFromM: 0 }, { courseId: 'tiny-block', fromM: 0, courseFromM: 0 }]);
  });

  it('keeps places in their own world', () => {
    const p = normalisePlace({ v: 2, world: 'tiny-world', leg: { road: 'tiny-west', reverse: false }, alongM: 300, at: 5 })!;
    expect(p).toMatchObject({ world: 'tiny-world', alongM: 300 });
    expect(turnedRound(p)).toMatchObject({ world: 'tiny-world', leg: { road: 'tiny-west', reverse: true }, alongM: 600 });
    expect(describePlace(p)).toBe('West side, 0.3 km past Low end, heading for Hub');
    expect(normalisePlace({ ...p, leg: { road: 'mill-lane', reverse: false } })).toBeNull(); // a road of the other world
    expect(WorldNav.free(p).world).toBe(tiny);
    expect(WorldNav.free(p).placeAt(100, 6)).toMatchObject({ world: 'tiny-world', alongM: 400 });
    expect(WorldNav.free().world).toBe(home);
    expect(WorldNav.free(null, null, tiny).world).toBe(tiny);
  });

  it('has its own shops', () => {
    const [shop] = worldShops(tiny);
    expect(worldShops(tiny)).toHaveLength(1);
    expect(shop).toMatchObject({ id: 'tiny-cycles', world: 'tiny-world', near: 'tiny-hub' });
    expect(WorldNav.free(shopPlace(shop!)).world).toBe(tiny);
    expect(worldShops(home).every((s) => s.world === home.id)).toBe(true);
  });

  it('has its own locked roads, prices and appeal', () => {
    const v = startingView(tiny);
    expect(lockableRoads(tiny)).toEqual(['tiny-south', 'tiny-west']);
    expect(missingRoads(tiny, v, 'tiny-loop')).toEqual([]);
    expect(missingRoads(tiny, v, 'tiny-block')).toEqual(['tiny-south', 'tiny-west']);
    expect(roadPrice(tiny, 'tiny-west', 0)).toBeGreaterThan(roadPrice({ ...tiny, appeal: {} }, 'tiny-west', 0));
    const access = new RoadAccess(tiny, { ...v, balance: 1000 });
    const nav = new WorldNav(tiny, tiny.courses[0]!, undefined, access);
    expect(nav.snapshot(1900).locked).toEqual(['tiny-south', 'tiny-west']);
    expect(access.unlock('tiny-south')).toMatchObject({ road: 'tiny-south' });
  });

  it('is explored alongside the first, out of one pocket', () => {
    const worlds = [home, tiny];
    const s = { ...newExploration(0), unlocked: [{ road: 'tiny-west', cost: 30, at: 1 }, { road: 'mill-lane', cost: 40, at: 2 }] };
    expect(normaliseExploration(JSON.parse(JSON.stringify(s)), worlds)).toEqual(s);
    expect(earnings(worlds, [lap], 0)[0]!.firsts).toMatchObject([{ course: 'tiny-loop' }]);
    const v = explorationView(worlds, s, [lap], [lap]);
    expect(v).toMatchObject({ unlocked: ['tiny-west', 'mill-lane'], spent: 70, done: ['tiny-loop'] });
    expect(riddenIn(tiny, v.ridden)).toEqual({ riddenM: loopM, totalM: 5700 });
    // The home world is as it would be without the other.
    const alone = explorationView([home], s, [], []).ridden;
    expect(riddenIn(home, v.ridden).riddenM).toBe(0);
    expect(riddenIn(home, v.ridden).totalM).toBeCloseTo(alone.totalM, 6);
    // The view is for every world: a map of one leaves the other's roads out.
    const grid = new ExploredGrid(tiny, v.ridden, v.done);
    expect(grid.cells.some((c) => c > 0)).toBe(true);
    expect(new ExploredGrid(home, v.ridden, v.done).cells.every((c) => c === 0)).toBe(true);
  });
});
