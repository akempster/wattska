import { describe, expect, it } from 'vitest';
import { pathPose, routePath, atShop, homeWorld, DEFAULT_PROFILE, freeRideRoute, lockableRoads, RideEngine, roadKey, SHOP_LANE_M, junctionCurves, LOOKS, normaliseLook, normalisePlace, normaliseProfile, riderLook, roadById, seaDepth, shopPlace, unlockedBetween, worldScenery, worldShops, WorldNav, DEFAULT_JERSEY_COLOUR, riverNear } from '../src/index.ts';

const world = homeWorld();
const shops = worldShops(world);
const shop = (id: string) => shops.find((s) => s.id === id)!;

/** Ride distance of the harbour along a course: planning ahead as the rider goes. */
function harbourAt(nav: WorldNav): number {
  for (let d = 0; d < 20_000; d += 1000) {
    nav.update(d);
    const l = nav.legList.find((x) => x.road === 'estuary-road');
    if (l) return l.startD + l.lengthM;
  }
  throw new Error('no harbour');
}

describe('bike shops', () => {
  it('stand by their roads, off every road, out of the water and clear of other buildings', () => {
    expect(shops).toHaveLength(3);
    const roadPts = [...world.roads.flatMap((r) => r.pts), ...junctionCurves(world).flatMap((c) => c.pts)];
    const s = worldScenery(world)!;
    for (const b of shops) {
      let d = Infinity;
      for (const p of roadPts) d = Math.min(d, Math.hypot(p.x - b.x, p.z - b.z));
      expect(d, b.id).toBeGreaterThan(11);
      expect(d, b.id).toBeLessThan(18);
      expect(seaDepth(s.water, b.x, b.z)).toBeLessThan(-25);
      expect(riverNear(s.water, b.x, b.z).dist).toBeGreaterThan(25);
      const l = s.landmarks.find((x) => x.kind === 'bike-shop' && x.x === b.x)!;
      expect(l.rot).toBe(b.rot);
      for (const o of s.landmarks) if (o !== l) expect(Math.hypot(o.x - b.x, o.z - b.z), `${b.id} and a ${o.kind}`).toBeGreaterThanOrEqual(13);
    }
  });

  it('face the road', () => {
    for (const b of shops) {
      // A few metres out of the front door is nearer the road.
      const door = { x: b.x - Math.sin(b.rot) * 8, z: b.z + Math.cos(b.rot) * 8 };
      const dist = (p: { x: number; z: number }) => Math.min(...roadById(world, b.road).pts.map((q) => Math.hypot(q.x - p.x, q.z - p.z)));
      expect(dist(door), b.id).toBeLessThan(dist(b) - 6);
    }
  });

  it('each sit down a short lane of their own off a junction, always open, never taken unless picked', () => {
    for (const b of shops) {
      const lane = roadById(world, b.road);
      expect(lane.shop).toBe(b.id);
      expect(lane.from).toBe(b.near);
      expect(lane.lengthM).toBe(SHOP_LANE_M);
      expect(lockableRoads(world)).not.toContain(lane.id);
      expect(roadKey(world, lane.id)).toBeNull();
    }
    expect(shop('village-cycles').near).toBe('village');
    expect(shop('harbour-wheels').near).toBe('harbour');
    expect(shop('summit-cycles').near).toBe('pass');
    // Every course rides straight past the lanes.
    for (const c of world.courses) expect(c.legs.some((l) => roadById(world, l.road).shop), c.id).toBe(false);
    // The harbour is a junction now, but riding through it on a course still keeps to the course.
    const nav = new WorldNav(world, world.courses.find((c) => c.id === 'valley-river-2')!);
    const atD = harbourAt(nav);
    const j = nav.junction(atD - 100)!;
    expect(j.name).toBe('Harbour');
    expect(j.options[j.choice]!.leg.road).toBe('coast-road');
    expect(j.options.find((o) => o.shop)).toMatchObject({ road: 'Harbour Wheels' });
    // At the village: out of the shop, the four roads; along any of them, the other three and the shop.
    expect(WorldNav.free(shopPlace(shop('village-cycles'))).junction(0)!.options).toHaveLength(4);
    const inner = roadById(world, 'mill-lane-end');
    const fromMill = WorldNav.free({ v: 2, world: world.id, leg: { road: inner.id, reverse: inner.to !== 'village' }, alongM: 0, at: 0 });
    expect(fromMill.junction(0)!.options.map((o) => !!o.shop)).toEqual(expect.arrayContaining([true, false, false, false]));
    expect(fromMill.junction(0)!.options).toHaveLength(4);
  });

  it('pick the lane, stop at the door, ride back out and carry on along the course', () => {
    const c = world.courses.find((x) => x.id === 'valley-river-2')!;
    const nav = new WorldNav(world, c);
    const atD = harbourAt(nav);
    const toHarbour = nav.legList.findIndex((l) => l.road === 'estuary-road');
    const j = nav.junction(atD - 100)!;
    expect(nav.pick(atD - 100, j.options.findIndex((o) => o.shop))).toBe(true);
    const s = shop('harbour-wheels');
    const door = nav.doorAhead(atD - 100)!;
    expect(door).toBeCloseTo(atD + s.atM, 0);
    expect(nav.shop(door - 50)).toMatchObject({ id: s.id });
    // Coming from Mill bridge the lane is off to the left, though the door in it is on the right.
    const before = nav.shop(atD - 100)!;
    expect(before).toMatchObject({ side: 1 });
    expect(before.turn).toBeCloseTo(j.options.find((o) => o.shop)!.turn, 5);
    expect(before.turn).toBeLessThan(-0.5);
    expect(nav.shop(atD + 5)!.turn).toBeUndefined();
    expect(atShop(nav.shop(door))).toBe(true);
    // Round the end of the lane and back out: at the harbour again, the course carries on.
    const legs = nav.legList.map((l) => l.road);
    expect(legs.slice(toHarbour, toHarbour + 4)).toEqual(['estuary-road', s.road, s.road, 'coast-road']);
    const back = nav.junction(atD + 2 * SHOP_LANE_M - 50)!;
    expect(back.name).toBe('Harbour');
    expect(back.options[back.choice]!.leg.road).toBe('coast-road');
    expect(back.options[back.choice]!.course).toBe(true);
    // Not offered: the lane again, while you're coming out of it.
    expect(back.options.some((o) => o.leg.road === s.road && !o.leg.reverse)).toBe(false);
  });

  it('left and right at the junction are as the rider sees them coming out, whichever way they came in', () => {
    const vc = shop('village-cycles');
    const roads = world.roads.filter((r) => r.id.endsWith('-end') && (r.from === 'village' || r.to === 'village'));
    expect(roads).toHaveLength(4);
    for (const road of roads) {
      const nav = WorldNav.free({ v: 2, world: world.id, leg: { road: road.id, reverse: road.to !== 'village' }, alongM: 0, at: 0 });
      const j = nav.junction(0)!;
      expect(nav.pick(0, j.options.findIndex((o) => o.shop))).toBe(true);
      const straightOn = j.options.filter((o) => !o.shop).reduce((a, b) => (Math.abs(b.turn) < Math.abs(a.turn) ? b : a));
      const door = nav.doorAhead(j.atD)!;
      nav.turnAtDoor(door);
      const back = nav.junction(door + 5)!;
      const direct = WorldNav.free(shopPlace(vc)).junction(0)!;
      expect(back.options.map((o) => [o.road, o.turn]), road.id).toEqual(direct.options.map((o) => [o.road, o.turn]));
      for (const [i, o] of back.options.entries()) if (i) expect(o.turn).toBeGreaterThan(back.options[i - 1]!.turn);
      // Not picking still carries on the way they were going.
      expect(back.options[back.choice]!.road, road.id).toBe(straightOn.road);
    }
  });

  it('stop the bike at the door, and let it go when you leave', () => {
    // Along the coast road, 300 m short of the harbour.
    const coast = roadById(world, 'coast-road');
    const leg = { road: coast.id, reverse: coast.to !== 'harbour' };
    const nav = WorldNav.free({ v: 2, world: world.id, leg, alongM: Math.round(coast.lengthM - 300), at: 0 });
    const eng = new RideEngine({ route: freeRideRoute(homeWorld()), profile: DEFAULT_PROFILE, nav, test: 'sim' });
    eng.start(0);
    const j = nav.junction(0)!;
    expect(eng.pickWay(j.options.findIndex((o) => o.shop))).toBe(true);
    const lane = nav.legList.find((l) => l.road === shop('harbour-wheels').road)!;
    const door = lane.startD + shop('harbour-wheels').atM;
    let t = 0;
    const pedal = (s: number, w = 300) => {
      for (const end = t + s * 1000; t < end; ) {
        t += 250;
        eng.pushTelemetry({ powerW: w, cadenceRpm: 90 }, t);
        eng.tick(t);
      }
    };
    pedal(120);
    expect(eng.atShopDoor).toBe(true);
    expect(eng.snapshot(t).distanceM).toBeCloseTo(door, 3);
    expect(eng.snapshot(t).speedMs).toBe(0);
    expect(atShop(eng.snapshot(t).nav!.shop)).toBe(true);
    pedal(10); // still held, however hard you push
    expect(eng.snapshot(t).distanceM).toBeCloseTo(door, 3);
    eng.leaveShop();
    // Facing back up the lane at once, not riding on past the door to turn.
    const out = nav.legList.find((l) => l.road === lane.road && l.reverse)!;
    expect(out.startD).toBeCloseTo(door, 3);
    const heading = (d: number) => pathPose(nav.route(), routePath(nav.route()), d).heading;
    const turned = heading(door) - heading(door - 5);
    expect(Math.cos(turned)).toBeCloseTo(-1, 2);
    pedal(60);
    expect(eng.atShopDoor).toBe(false);
    // Back out and on along the estuary road.
    expect(eng.snapshot(t).distanceM).toBeGreaterThan(door + 200);
    expect(nav.legList.map((l) => l.road)).toContain('estuary-road');
  });

  it('are places a free ride can start from: at the door, facing back up the lane', () => {
    for (const s of shops) {
      const p = shopPlace(s);
      expect(normalisePlace(p)).toEqual(p);
      const free = WorldNav.free(p);
      expect(atShop(free.shop(0))).toBe(true);
      expect(free.doorAhead(0)).toBeNull();
      expect(free.junction(0)!.name).toBe(world.nodes.find((n) => n.id === s.near)!.name);
    }
    const nav = WorldNav.free(shopPlace(shop('village-cycles')));
    expect(nav.junction(0)!.options.some((o) => o.shop)).toBe(false);
  });
});

describe('looks', () => {
  it('starts everyone with something in every slot, and ids are unique', () => {
    for (const s of LOOKS) {
      expect(s.items[0]!.level, s.id).toBe(1);
      expect(new Set(s.items.map((i) => i.id)).size).toBe(s.items.length);
    }
  });

  it('keeps valid choices in the profile and drops the rest', () => {
    const p = normaliseProfile({ look: { frame: 'red', helmet: 'white', shoes: 'glass', hat: 'top' } as never });
    expect(p.look).toEqual({ frame: 'red' }); // white is what you start with
    expect(normaliseLook({ frame: 7 })).toBeUndefined();
    expect(normaliseProfile({}).look).toBeUndefined();
  });

  it('works out what to draw', () => {
    expect(riderLook({})).toMatchObject({ jersey: DEFAULT_JERSEY_COLOUR, trim: null, wheels: 'deep', helmet: '#f4f5f6' });
    expect(riderLook({ jerseyColour: '#112233', look: { jersey: 'white-sleeves', wheels: 'disc' } })).toMatchObject({ jersey: '#112233', trim: 'sleeves', trimColour: '#f4f5f6', wheels: 'disc' });
    expect(riderLook({ look: { jersey: 'gold-band' } }).trim).toBe('band');
  });

  it('knows what a new level unlocks', () => {
    expect(unlockedBetween(1, 1)).toEqual([]);
    expect(unlockedBetween(1, 2).every((i) => i.level === 2)).toBe(true);
    expect(unlockedBetween(0, 99)).toHaveLength(LOOKS.flatMap((s) => s.items).length);
  });
});
