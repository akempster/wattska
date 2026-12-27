/**
 * Bike shops by the roads of the world: each area's hubs, where a free ride can
 * start from and where you change how you and your bike look (looks.ts). A shop
 * belongs to a road, some way along it, and stands back on one side.
 */
import type { Leg, World } from './world.ts';

export interface Shop {
  id: string;
  /** The world it's in. */
  world: string;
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

/** From the middle of the road to the middle of the building (m). */
export const SHOP_BACK_M = 14;
/** The door is this far before the end of its lane: where the bike stops. */
export const SHOP_DOOR_FROM_END_M = 20;

/** Shops stand on the right of their lane, going in. */
const SIDE = 1;

const cache = new Map<string, Shop[]>();

/** The world's bike shops, one at the end of each shop lane (world.ts). */
export function worldShops(world: World): readonly Shop[] {
  let shops = cache.get(world.id);
  if (!shops) {
    shops = world.roads
      .filter((r) => r.shop)
      .map((road): Shop => {
        const id = road.shop!;
        const atM = road.lengthM - SHOP_DOOR_FROM_END_M;
        const a = road.pts[0]!;
        const b = road.pts[road.pts.length - 1]!;
        const h = Math.atan2(b.z - a.z, b.x - a.x);
        const x = a.x + Math.cos(h) * atM - Math.sin(h) * SHOP_BACK_M * SIDE;
        const z = a.z + Math.sin(h) * atM + Math.cos(h) * SHOP_BACK_M * SIDE;
        return { id, world: world.id, name: road.name, near: road.from, road: road.id, atM, side: SIDE, x, z, rot: h + Math.PI };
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
  /** On your left (-1) or right (1), once you're in its lane. */
  side: -1 | 1;
  /** Which way its lane goes at the junction (radians, right positive): only until you're in it (added in 0.2; optional). */
  turn?: number;
}

/** A shop shows from this far before its door. */
export const SHOP_NOTICE_M = 300;
/** Stopping this close to the door, either side, is stopping at the shop. */
export const SHOP_STOP_M = 30;

export const atShop = (s: ShopAhead | null | undefined): boolean => !!s && Math.abs(s.inM) <= SHOP_STOP_M;

/** How far along a leg, the way it's ridden, a shop's door is. */
export const shopAlong = (shop: Shop, leg: Leg, roadM: number): number => (leg.reverse ? roadM - shop.atM : shop.atM);
