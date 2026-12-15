import { describe, expect, it } from 'vitest';
import { atShop, builtInWorld, junctionCurves, LOOKS, normaliseLook, normalisePlace, normaliseProfile, riderLook, roadById, seaDepth, shopPlace, unlockedBetween, worldScenery, worldShops, WorldNav, DEFAULT_JERSEY_COLOUR, riverNear } from '../src/index.ts';

const world = builtInWorld();
const shops = worldShops(world);
const shop = (id: string) => shops.find((s) => s.id === id)!;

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

  it('come up on the right side, count down, and go once passed', () => {
    const s = shop('harbour-wheels');
    const L = roadById(world, 'coast-road').lengthM;
    const out = new WorldNav(world, null, [{ road: 'coast-road', reverse: false }]);
    const back = new WorldNav(world, null, [{ road: 'coast-road', reverse: true }]);
    expect(out.shop(s.atM - 100)).toMatchObject({ id: s.id, side: s.side });
    expect(out.shop(s.atM - 100)!.inM).toBeCloseTo(100, 3);
    expect(back.shop(L - s.atM - 100)).toMatchObject({ id: s.id, side: -s.side });
    expect(back.shop(L - s.atM - 301)).toBeNull();
    expect(out.shop(s.atM + 20)!.inM).toBeCloseTo(-20, 3);
    expect(out.shop(s.atM + 31)).toBeNull();
    expect(atShop(out.shop(s.atM - 31))).toBe(false);
    expect(atShop(out.shop(s.atM - 29))).toBe(true);
  });

  it('are seen across a junction, and are there when you set off from the door or turn round at it', () => {
    const s = shop('village-cycles');
    // Through the village from Mill lane: the shop is on the road beyond.
    const nav = new WorldNav(world, null, [{ road: 'mill-lane-end', reverse: true }, { road: 'willow-lane-end', reverse: true }]);
    const end = roadById(world, 'mill-lane-end').lengthM;
    expect(nav.shop(end - 50)!.inM).toBeCloseTo(180, 0);
    for (const away of [false, true]) {
      const free = WorldNav.free(shopPlace(s, away));
      expect(atShop(free.shop(0))).toBe(true);
      expect(free.shop(0)!.inM).toBeCloseTo(25, 0);
      expect(atShop(free.shop(50))).toBe(true);
      expect(free.shop(60)).toBeNull();
    }
    const turned = WorldNav.free(shopPlace(s));
    expect(turned.turnRound(40)).toBe(true);
    expect(turned.shop(40)!.id).toBe(s.id);
  });

  it('are places a free ride can start from, and the village one leads over the start line', () => {
    for (const s of shops)
      for (const away of [false, true]) {
        const p = shopPlace(s, away);
        expect(normalisePlace(p)).toEqual(p);
      }
    const nav = WorldNav.free(shopPlace(shop('village-cycles')));
    expect(nav.junction(0)!.name).toBe('Village');
    expect(nav.route().lapLinesM![0]).toBeCloseTo(155, 0);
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
