/**
 * Bike shops by the roads of the world: each area's hubs, where a free ride can
 * start from and where you change how you and your bike look (looks.ts). A shop
 * belongs to a road, some way along it, and stands back on one side.
 */
import type { Leg, World } from './world.ts';

export interface Shop {
  id: string;
  name: string;
  /** Node it's near. */
  near: string;
  road: string;
  /** Metres along the road from its start. */
  atM: number;
  /** Side of the road it's on, going from the road's start: -1 left, 1 right. */
  side: -1 | 1;
  /** The middle of the building. */
  x: number;
  z: number;
  /** Which way it lies, like a landmark's `rot`: its front (+z in its own frame) faces the road. */
  rot: number;
}

interface ShopSpec {
  id: string;
  name: string;
  near: string;
  road: string;
  /** Metres out from `near` along the road. */
  outM: number;
  side: -1 | 1;
}

/** From the middle of the road to the middle of the building (m). */
export const SHOP_BACK_M = 14;

const SPECS: Record<string, ShopSpec[]> = {
  'neutron-valley': [
    // On the way into the village, so setting off straight on crosses the courses' start line.
    { id: 'village-cycles', name: 'Village Cycles', near: 'village', road: 'willow-lane-end', outM: 130, side: 1 },
    { id: 'harbour-wheels', name: 'Harbour Wheels', near: 'harbour', road: 'coast-road', outM: 140, side: 1 },
    { id: 'summit-cycles', name: 'Summit Cycles', near: 'pass', road: 'west-ramp', outM: 130, side: 1 },
  ],
};

const cache = new Map<string, Shop[]>();

export function worldShops(world: World): readonly Shop[] {
  let shops = cache.get(world.id);
  if (!shops) {
    shops = (SPECS[world.id] ?? []).map((s) => {
      const road = world.roads.find((r) => r.id === s.road)!;
      const atM = road.from === s.near ? s.outM : road.lengthM - s.outM;
      let d = 0;
      let i = 1;
      for (; i < road.pts.length - 1; i++) {
        const step = Math.hypot(road.pts[i]!.x - road.pts[i - 1]!.x, road.pts[i]!.z - road.pts[i - 1]!.z);
        if (d + step >= atM) break;
        d += step;
      }
      const a = road.pts[i - 1]!;
      const b = road.pts[i]!;
      const h = Math.atan2(b.z - a.z, b.x - a.x);
      const x = a.x + Math.cos(h) * (atM - d) - Math.sin(h) * SHOP_BACK_M * s.side;
      const z = a.z + Math.sin(h) * (atM - d) + Math.cos(h) * SHOP_BACK_M * s.side;
      return { id: s.id, name: s.name, near: s.near, road: s.road, atM, side: s.side, x, z, rot: h + (s.side > 0 ? Math.PI : 0) };
    });
    cache.set(world.id, shops);
  }
  return shops;
}

/** The shop coming up, or the one you're outside. */
export interface ShopAhead {
  id: string;
  name: string;
  /** Metres to its door; a little below 0 just past it. */
  inM: number;
  /** On your left (-1) or right (1). */
  side: -1 | 1;
}

/** A shop shows from this far before its door. */
export const SHOP_NOTICE_M = 300;
/** Stopping this close to the door, either side, is stopping at the shop. */
export const SHOP_STOP_M = 30;

export const atShop = (s: ShopAhead | null | undefined): boolean => !!s && Math.abs(s.inM) <= SHOP_STOP_M;

/** How far along a leg, the way it's ridden, a shop's door is. */
export const shopAlong = (shop: Shop, leg: Leg, roadM: number): number => (leg.reverse ? roadM - shop.atM : shop.atM);
