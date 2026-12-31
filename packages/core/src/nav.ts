/**
 * Riding through a connected world: which roads you take at junctions
 * (docs/world.md).
 *
 * The navigator keeps the "ride road": the legs ridden so far plus the way
 * ahead, laid end to end as one Route that the ride engine rides. Distance
 * along it only ever grows. The way ahead follows the course you started
 * on, or goes straight on once you've left it; a choice at the next
 * junction re-plans everything after it.
 *
 * A free ride has no course: it starts at a place in the world (where you last
 * stopped) and goes straight on at each junction unless you choose.
 *
 * Roads can be locked (exploration.ts). The plan never takes a locked road by
 * itself; picking one that can be afforded buys it as the rider enters it, and
 * where every way on is locked the plan turns round.
 */
import { roadKey, type RoadAccess, type Unlock } from './exploration.ts';
import { placeOnCutRoad } from './olddata.ts';
import type { Route } from './route.ts';
import { SHOP_NOTICE_M, SHOP_STOP_M, shopAlong, worldShops, type Shop, type ShopAhead } from './shops.ts';
import { segmentsAlong } from './segments.ts';
import { courseDirection, coursesAlong, exits, freeRideId, homeWorld, legEnds, legLength, legToward, legHeading, legsRoute, longestCut, aheadBy, roomToTurn, turnSpan, worldById, type Course, type Leg, type World } from './world.ts';

/** Where a free ride stopped, so the next one can carry on from there. */
export interface WorldPlace {
  /** Missing on places saved before the village had a ring road, which cut the roads into it in two. */
  v?: 2;
  world: string;
  /** The road, and which way along it. */
  leg: Leg;
  /** Metres along the leg, in the direction ridden. */
  alongM: number;
  /** When it was left there (epoch ms): the newest wins between devices. */
  at: number;
  rideId?: string;
}

/** A place this close to the end of its road, or to the corner off it, is moved back, so the junction's choice is still ahead. */
const PLACE_END_M = 30;
const PLACE_CORNER_M = 20;
/** The way on is settled this far before its corner (m): a step of the ride road, so the rider isn't on it. */
const SETTLE_M = 10;

/** Check and tidy a stored or received place. Null if it isn't one, or its world or road isn't known here. */
export function normalisePlace(raw: unknown): WorldPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<WorldPlace>;
  const w = worldById(p.world);
  const road = w?.roads.find((r) => r.id === p.leg?.road);
  if (!w || !road || typeof p.leg!.reverse !== 'boolean') return null;
  if (typeof p.alongM !== 'number' || !Number.isFinite(p.alongM) || typeof p.at !== 'number' || !Number.isFinite(p.at)) return null;
  const saved: Leg = { road: road.id, reverse: p.leg!.reverse };
  const { leg, alongM } = p.v === 2 ? { leg: saved, alongM: p.alongM } : placeOnCutRoad(w, saved, p.alongM);
  return {
    v: 2,
    world: w.id,
    leg,
    alongM: Math.round(Math.max(0, Math.min(alongM, legLength(w, leg) - Math.max(PLACE_END_M, longestCut(w, leg) + PLACE_CORNER_M)))),
    at: Math.max(0, p.at),
    ...(typeof p.rideId === 'string' && p.rideId.length <= 100 ? { rideId: p.rideId } : {}),
  };
}

/** The same spot, facing the other way. */
export function turnedRound(place: WorldPlace): WorldPlace {
  const p = normalisePlace(place);
  if (!p) return place;
  const leg = { road: p.leg.road, reverse: !p.leg.reverse };
  return normalisePlace({ ...p, v: 2, leg, alongM: legLength(worldById(p.world)!, leg) - p.alongM }) ?? p;
}

/** Where a free ride starts afresh: at the start of the world's first course, or of it the other way round. */
export function worldStart(w: World, reverse = false): WorldPlace {
  const id = courseDirection(w.courses[0]!.id, reverse);
  return { v: 2, world: w.id, leg: w.courses.find((c) => c.id === id)!.legs[0]!, alongM: 0, at: 0 };
}

/** "Willow lane, 2.3 km past Willows, heading for Village". */
export function describePlace(place: WorldPlace): string {
  const p = normalisePlace(place);
  if (!p) return 'Somewhere unknown';
  const w = worldById(p.world)!;
  // Both ends looked at past any gate: along the whole lane, not the piece of it this side of the ring road.
  const to = legToward(w, p.leg);
  const from = legToward(w, { road: p.leg.road, reverse: !p.leg.reverse });
  const road = w.roads.find((r) => r.id === p.leg.road)!.name;
  return `${road}, ${((p.alongM + from.beyondM) / 1000).toFixed(1)} km past ${from.node.name ?? from.node.id}, heading for ${to.node.name ?? to.node.id}`;
}

/** At a shop's door, facing back up its lane to the junction. */
export function shopPlace(shop: Shop): WorldPlace {
  const w = worldById(shop.world)!;
  const road = w.roads.find((r) => r.id === shop.road)!;
  const leg = { road: road.id, reverse: true };
  return { v: 2, world: w.id, leg, alongM: Math.round(shopAlong(shop, leg, road.lengthM)), at: 0 };
}

/** Free ride in a world as a Route to pick from the list: from its first course's start, until a place is given to WorldNav.free. */
export function freeRideRoute(world: World): Route {
  return WorldNav.free(null, null, world).route();
}

/** Keep at least this much road planned ahead of the rider. */
const PLAN_AHEAD_M = 3000;
/** Junction choices open this far before it. */
export const JUNCTION_NOTICE_M = 400;

export interface NavLeg extends Leg {
  /** Ride distance where riding this leg starts. */
  startD: number;
  /** How far along the road that is (0 unless the ride began, or turned round, part way). */
  beginM: number;
  /** Metres of it ridden or planned. */
  lengthM: number;
}

/** Where every way on is locked, turn round this far before the junction. */
const TURN_BACK_M = 45;
/** At the end of a shop's lane the rider swings round this far before its end, past the door. */
const SHOP_TURN_FROM_END_M = 12;
/** No turning round this close to a junction, where the road bends from one leg into the next. */
const TURN_CLEAR_M = 85;
/** Nor within this of the ride's start or the last turn. */
const TURN_APART_M = 25;
/** Why the rider can't turn round here, or 'ok'. */
export type TurnRound = 'ok' | 'junction' | 'soon';

export interface JunctionOption {
  leg: Leg;
  /** Road name. */
  road: string;
  /** Where it goes (node name). */
  toward: string;
  /** Turn angle, radians: negative left, positive right. */
  turn: number;
  /** True if it carries on along the course. */
  course: boolean;
  /** Courses that set off this way (at the village, and out through its ring road's gates). */
  starts?: string[];
  /** The road is locked: what it costs, and whether the rider has enough. */
  locked?: { price: number; afford: boolean };
  /** Not a way on: turn round before the junction (offered when every road on is locked). */
  turnBack?: boolean;
  /** A bike shop's lane: picking it takes you to the shop's door, where the bike stops. */
  shop?: boolean;
}

export interface Junction {
  node: string;
  name: string;
  /** Ride distance of the junction. */
  atD: number;
  options: JunctionOption[];
  choice: number;
}

/** A stretch of the ride that followed a course: ride distance [fromM, toM) is course distance courseFromM onwards. */
export interface CourseSection {
  courseId: string;
  fromM: number;
  toM: number;
  courseFromM: number;
  /** Moving time spent in the section (s); filled in when the ride is saved. */
  movingS?: number;
}

const SECTION_RE = /^[a-zA-Z0-9_-]{1,80}$/;

/** Sections as one short string for an upload URL: "id:from:to:courseFrom:movingS;…" (metres and seconds, rounded). */
export function encodeSections(sections: CourseSection[]): string {
  return sections
    .map((s) => [s.courseId, Math.round(s.fromM), Math.round(s.toM), Math.round(s.courseFromM), Math.round(s.movingS ?? 0)].join(':'))
    .join(';');
}

/** The reverse of encodeSections; anything malformed is dropped. At most 200 sections. */
export function parseSections(raw: unknown): CourseSection[] {
  if (typeof raw !== 'string' || raw.length > 20_000) return [];
  const out: CourseSection[] = [];
  for (const part of raw.split(';').slice(0, 200)) {
    const [id, ...nums] = part.split(':');
    const [fromM, toM, courseFromM, movingS] = nums.map(Number);
    if (!id || !SECTION_RE.test(id) || nums.length !== 4) continue;
    if (![fromM, toM, courseFromM, movingS].every((n) => Number.isFinite(n) && n! >= 0) || toM! <= fromM!) continue;
    out.push({ courseId: id, fromM: fromM!, toM: toM!, courseFromM: courseFromM!, movingS: movingS! });
  }
  return out;
}

/** Sent with each snapshot so other screens can rebuild the ride road. */
export interface NavSnapshot {
  world: string;
  /** The course you started on; null on a free ride. */
  courseId: string | null;
  /** Every leg of the ride road (ridden and planned), in order. */
  legs: Leg[];
  /** On the starting course right now. */
  onCourse: boolean;
  /** The next junction, once it's within JUNCTION_NOTICE_M. */
  junction: Junction | null;
  /** The bike shop coming up or alongside (added in 0.2; optional). */
  shop?: ShopAhead | null;
  /** Roads closed to the rider, left out when none are (added in 0.2; optional). */
  locked?: string[];
}

/** The same road, the same way (whatever part of it). */
const sameLeg = (a: Leg, b: Leg) => a.road === b.road && a.reverse === b.reverse;

/** A leg as plain data, with only the part-way marks it needs. */
const plainLeg = (l: Leg): Leg => ({
  road: l.road,
  reverse: l.reverse,
  ...(l.fromM ? { fromM: l.fromM } : {}),
  ...(l.toM != null ? { toM: l.toM } : {}),
});

/** Lay legs end to end from ride distance 0. */
function place(world: World, legs: Leg[]): NavLeg[] {
  let d = 0;
  return legs.map((l) => {
    const beginM = l.fromM ?? 0;
    const lengthM = (l.toM ?? legLength(world, l)) - beginM;
    const out = { ...plainLeg(l), startD: d, beginM, lengthM };
    d += lengthM;
    return out;
  });
}

export class WorldNav {
  readonly world: World;
  /** The course you started on, or null on a free ride. */
  readonly course: Course | null;
  private legs: NavLeg[];
  private cached: Route | null = null;
  /** Bumped whenever the ride road changes. */
  version = 0;
  /** Which roads are open; null when they all are. */
  private readonly access: RoadAccess | null;
  /** Roads bought on this ride, oldest first. */
  readonly unlocks: Unlock[] = [];

  constructor(world: World, course: Course | null, legs?: Leg[], access: RoadAccess | null = null) {
    this.world = world;
    this.access = access;
    this.course = course;
    this.legs = place(world, legs ?? []);
    if (!legs) this.extend(0);
  }

  /** A free ride from a place, in the world it's in, or (without one) from the start of a world's first course. */
  static free(from?: WorldPlace | null, access: RoadAccess | null = null, world: World = homeWorld()): WorldNav {
    const p = from ? normalisePlace(from) : null;
    const w = worldById(p?.world) ?? world;
    const nav = new WorldNav(w, null, [p ? { ...p.leg, fromM: p.alongM } : w.courses[0]!.legs[0]!], access);
    nav.update(0);
    return nav;
  }

  /** Navigation for a course or free ride in a world, or null for any other route. */
  static forRoute(route: Route, access: RoadAccess | null = null): WorldNav | null {
    const w = worldById(route.world);
    if (!w) return null;
    if (route.id === freeRideId(w)) return WorldNav.free(null, access, w);
    const c = w.courses.find((x) => x.id === route.id);
    return c ? new WorldNav(w, c, undefined, access) : null;
  }

  /** The ride road as a Route (rebuilt only when it changes). */
  route(): Route {
    if (!this.cached) {
      const c = this.course;
      const name = `${this.world.name}: ${c?.name ?? 'Free ride'}`;
      // The line is where the course begins; on a free ride, where any course does.
      const firsts = (c ? [c] : this.world.courses).map((x) => x.legs[0]!);
      this.cached = {
        ...legsRoute(this.world, this.legs, c?.id ?? freeRideId(this.world), name, false),
        lapLinesM: this.legs.filter((l) => l.beginM === 0 && firsts.some((f) => sameLeg(f, l))).map((l) => l.startD),
        segmentLines: segmentsAlong(this.world, this.legs).flatMap(({ seg: { name, kind }, fromD, toD }) => [
          { d: fromD, name, kind, end: false },
          { d: toD, name, kind, end: true },
        ]),
      };
    }
    return this.cached;
  }

  get legList(): readonly NavLeg[] {
    return this.legs;
  }

  /** The nearest place within `withinM` of d where the ride road turns from one road onto another, how sharply (radians, negative left), and the ride distances its corner starts and ends at. */
  turnNear(d: number, withinM: number): { atD: number; turn: number; fromD: number; toD: number } | null {
    let best: { atD: number; turn: number; fromD: number; toD: number } | null = null;
    for (let i = 1; i < this.legs.length; i++) {
      if (this.legs[i - 1]!.toM != null) continue; // turned round, not onto another road
      const atD = this.legs[i]!.startD;
      if (Math.abs(atD - d) > withinM || (best && Math.abs(best.atD - d) <= Math.abs(atD - d))) continue;
      let turn = legHeading(this.world, this.legs[i]!) - legHeading(this.world, this.legs[i - 1]!, true);
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const span = turnSpan(this.world, this.legs[i - 1]!, this.legs[i]!);
      best = { atD, turn, fromD: atD + (span?.fromM ?? 0), toD: atD + (span?.toM ?? 0) };
    }
    return best;
  }

  /** Index of the leg under ride distance d. */
  /** Which leg of the ride d is on: it goes up at each junction passed, and on turning round. */
  legAt(d: number): number {
    for (let i = this.legs.length - 1; i >= 0; i--) if (this.legs[i]!.startD <= d) return i;
    return 0;
  }

  /** The course's leg after this one, if this leg is part of the course. */
  private courseNext(leg: Leg): Leg | null {
    if (!this.course) return null;
    const n = this.course.legs.length;
    const i = this.course.legs.findIndex((l) => sameLeg(l, leg));
    return i < 0 ? null : this.course.legs[(i + 1) % n]!;
  }

  /** The turn from the end of one leg onto another (radians, negative left). */
  private turnOnto(from: Leg, to: Leg): number {
    const turn = legHeading(this.world, to) - legHeading(this.world, from, true);
    return Math.atan2(Math.sin(turn), Math.cos(turn));
  }

  /**
   * Ways on from the end of a leg, left to right as the rider sees them; then turning round, if
   * every one of them is locked. `via`: coming out of a shop's lane, the leg ridden before it, so
   * the way along the course is the one it would have been without the stop.
   */
  options(leg: Leg, via: Leg | null = null): JunctionOption[] {
    const { to } = legEnds(this.world, leg);
    const next = this.courseNext(via ?? leg);
    const ways: JunctionOption[] = exits(this.world, to)
      .filter((l) => l.road !== leg.road)
      .map((l) => {
        const road = this.world.roads.find((r) => r.id === l.road)!;
        const end = legToward(this.world, l).node;
        const starts = coursesAlong(this.world, l).map((c) => c.name);
        return {
          leg: l,
          road: road.name,
          toward: end.name ?? end.id,
          turn: this.turnOnto(leg, l),
          course: !!next && sameLeg(next, l),
          ...(starts.length ? { starts } : {}),
          ...(road.shop ? { shop: true } : {}),
          ...this.lockOn(l.road),
        };
      })
      .sort((a, b) => a.turn - b.turn);
    const on = ways.filter((o) => !o.shop);
    if (on.length && on.every((o) => o.locked)) {
      const back = { road: leg.road, reverse: !leg.reverse };
      const end = legToward(this.world, back).node;
      ways.push({ leg: back, road: this.world.roads.find((r) => r.id === leg.road)!.name, toward: end.name ?? end.id, turn: Math.PI, course: false, turnBack: true });
    }
    return ways;
  }

  private lockOn(road: string): Pick<JunctionOption, 'locked'> {
    const a = this.access;
    return !a || a.isOpen(road) ? {} : { locked: { price: a.price(road), afford: a.canAfford(road) } };
  }

  /** What follows a leg when nobody chooses: the course if on it, else the straightest way. */
  private defaultNext(leg: Leg, sofar: readonly Leg[]): Pick<JunctionOption, 'leg' | 'turnBack'> {
    // The end of a shop's lane: swing round past the door and ride back out.
    if (this.isShopLane(leg.road) && !leg.reverse) return { leg: { road: leg.road, reverse: true }, turnBack: true };
    // The rest of a road that's been picked (the far side of the ring road) will be open by then.
    // A shop's lane is only ever taken when picked.
    const via = this.cameIn(leg, sofar);
    const opts = this.options(leg, via).filter((o) => !o.shop && (!o.locked || this.onRoad(sofar, o.leg.road)));
    const c = opts.find((o) => o.course);
    if (c) return c;
    // A dead end: turn round.
    if (!opts.length) return { leg: { road: leg.road, reverse: !leg.reverse } };
    // Out of a shop's lane, straight on is the way the rider was going before the stop.
    const off = (o: JunctionOption) => Math.abs(this.turnOnto(via ?? leg, o.leg));
    return opts.reduce((a, b) => (off(b) < off(a) ? b : a));
  }

  isShopLane(road: string): boolean {
    return !!this.world.roads.find((r) => r.id === road)?.shop;
  }

  /** Coming back out of a shop's lane: the leg ridden before going in, if any. `legs` ends with `leg`. */
  private cameIn(leg: Leg, legs: readonly Leg[]): Leg | null {
    if (!leg.reverse || !this.isShopLane(leg.road)) return null;
    for (let i = legs.length - 1; i > 0; i--) {
      if (!sameLeg(legs[i]!, leg)) continue;
      const before = legs[i - 2];
      return legs[i - 1]?.road === leg.road && before && !this.isShopLane(before.road) ? before : null;
    }
    return null;
  }

  /**
   * Ride distance of the next shop door ahead of d, while on the way down its lane (or about to
   * turn into it): where the bike is brought to a stop. Null otherwise.
   */
  doorAhead(d: number): number | null {
    for (const l of this.legs) {
      if (l.startD + l.lengthM < d) continue;
      if (l.startD > d + 200) break;
      if (l.reverse || !this.isShopLane(l.road)) continue;
      const shop = worldShops(this.world).find((s) => s.road === l.road);
      if (!shop) continue;
      const door = l.startD + shop.atM - l.beginM;
      if (door >= d - 0.5) return door;
    }
    return null;
  }

  /** Whether these legs include any part of a road. */
  private onRoad(legs: readonly Leg[], road: string): boolean {
    const key = roadKey(this.world, road);
    return legs.some((l) => l.road === road || (key != null && roadKey(this.world, l.road) === key));
  }

  /** Go on from the last of these legs: onto another road, or back along the same one. */
  private goOn(legs: Leg[], to: Pick<JunctionOption, 'leg' | 'turnBack'>): void {
    const last = { ...plainLeg(legs.at(-1)!) };
    delete last.toM;
    legs[legs.length - 1] = last;
    if (!to.turnBack) {
      legs.push(to.leg);
      return;
    }
    const lengthM = legLength(this.world, last);
    last.toM = Math.max((last.fromM ?? 0) + 1, lengthM - (this.isShopLane(last.road) ? SHOP_TURN_FROM_END_M : TURN_BACK_M));
    legs.push({ ...to.leg, fromM: lengthM - last.toM });
  }

  /** Plan ahead from leg index k (keeping legs 0..k) until PLAN_AHEAD_M past d. */
  private extend(d: number, keep = this.legs.length): void {
    const legs: Leg[] = this.legs.slice(0, keep);
    if (!legs.length) legs.push((this.course ?? this.world.courses[0]!).legs[0]!);
    let placed = place(this.world, legs);
    while (placed.at(-1)!.startD + placed.at(-1)!.lengthM < d + PLAN_AHEAD_M) {
      this.goOn(legs, this.defaultNext(legs.at(-1)!, legs));
      placed = place(this.world, legs);
    }
    this.setLegs(placed);
  }

  private setLegs(legs: NavLeg[]): void {
    const same = legs.length === this.legs.length && legs.every((l, i) => sameLeg(l, this.legs[i]!) && l.fromM === this.legs[i]!.fromM && l.toM === this.legs[i]!.toM);
    this.legs = legs;
    if (!same) {
      this.cached = null;
      this.version++;
    }
  }

  /** Keep the plan long enough. Returns true if the ride road changed. */
  update(d: number): boolean {
    const v = this.version;
    this.buyTo(d);
    const last = this.legs.at(-1)!;
    if (last.startD + last.lengthM < d + PLAN_AHEAD_M) this.extend(d);
    return this.version !== v;
  }

  /** Pay for any locked road the rider has come onto. */
  private buyTo(d: number): void {
    if (!this.access) return;
    for (const l of this.legs) {
      if (l.startD > d) break;
      const u = this.access.unlock(l.road);
      if (u) this.unlocks.push(u);
    }
  }

  /** Roads closed to the rider. One they've picked to unlock opens ahead of them. */
  private locked(): string[] {
    const a = this.access;
    if (!a) return [];
    return this.world.roads.filter((r) => !a.isOpen(r.id) && !this.onRoad(this.legs, r.id)).map((r) => r.id);
  }

  /** The next junction ahead of d, if within the notice distance, it has a real choice and the rider hasn't reached its corner. */
  junction(d: number): Junction | null {
    const k = this.legAt(d);
    const leg = this.legs[k]!;
    const atD = leg.startD + legLength(this.world, leg) - leg.beginM;
    if (atD - d > JUNCTION_NOTICE_M) return null;
    const options = this.options(leg, this.cameIn(leg, this.legs.slice(0, k + 1)));
    if (options.length < 2) return null;
    // Where the first of the corners begins the way on is settled: another would put the rider somewhere else.
    const ways = options.filter((o) => !o.turnBack && !(o.locked && !o.locked.afford)).map((o) => o.leg);
    if (d > atD - longestCut(this.world, leg, ways) - SETTLE_M) return null;
    const next = this.legs[k + 1] ?? this.defaultNext(leg, this.legs).leg;
    const choice = Math.max(0, options.findIndex((o) => sameLeg(o.leg, next)));
    const node = legEnds(this.world, leg).to;
    const n = this.world.nodes.find((x) => x.id === node)!;
    return { node, name: n.name ?? n.id, atD, options, choice };
  }

  /** The next shop along the ride road, from SHOP_NOTICE_M before its door until a little past it. */
  shop(d: number): ShopAhead | null {
    const shops = worldShops(this.world);
    for (const [i, l] of this.legs.entries()) {
      if (l.startD + l.lengthM < d - SHOP_STOP_M) continue;
      if (l.startD > d + SHOP_NOTICE_M) break;
      for (const s of shops) {
        if (s.road !== l.road) continue;
        const along = shopAlong(s, l, this.world.roads.find((r) => r.id === l.road)!.lengthM) - l.beginM;
        const inM = l.startD + along - d;
        // A little before this leg began still counts: set off from its door, or turned round there.
        if (along < -SHOP_STOP_M || along > l.lengthM + SHOP_STOP_M || inM < -SHOP_STOP_M || inM > SHOP_NOTICE_M) continue;
        const before = this.legs[i - 1];
        const turn = !l.reverse && l.startD > d && before ? { turn: this.turnOnto(before, l) } : {};
        return { id: s.id, name: s.name, inM, side: (l.reverse ? -s.side : s.side) as -1 | 1, ...turn };
      }
    }
    return null;
  }

  /** Pick the way left (-1) or right (+1) of the current choice at the coming junction, passing over roads the rider can't afford. Returns true if it changed. */
  choose(d: number, dir: -1 | 1): boolean {
    const j = this.junction(d);
    if (!j) return false;
    let to = j.choice + dir;
    while (j.options[to]?.locked && !j.options[to]!.locked!.afford) to += dir;
    return this.pick(d, to);
  }

  /** Pick way `to` (an index into the coming junction's options), if the rider can take it. Returns true if it changed. */
  pick(d: number, to: number): boolean {
    const j = this.junction(d);
    const o = j?.options[to];
    if (!j || !o || to === j.choice || (o.locked && !o.locked.afford)) return false;
    const k = this.legAt(d);
    const legs: Leg[] = this.legs.slice(0, k + 1);
    this.goOn(legs, j.options[to]!);
    this.legs = place(this.world, legs);
    this.extend(d, k + 2);
    this.cached = null;
    this.version++;
    return true;
  }

  /** Whether the rider could turn round at d: not where the road bends through a junction, nor right after the start or another turn. */
  canTurn(d: number): TurnRound {
    const k = this.legAt(d);
    const l = this.legs[k]!;
    const ridden = d - l.startD;
    if (k > 0 && this.legs[k - 1]!.toM != null && ridden < 1) return 'ok'; // not moved since: turn back again
    if (ridden < TURN_APART_M && (k === 0 || this.legs[k - 1]!.toM != null)) return 'soon';
    const along = l.beginM + ridden;
    if (along < TURN_CLEAR_M || legLength(this.world, l) - along < TURN_CLEAR_M) return 'junction';
    // Just after a sharp corner the rider is drawn ahead of their place, and needs room to get back in it.
    const from = k > 0 && this.legs[k - 1]!.toM == null ? this.legs[k - 1]! : null;
    return from && !roomToTurn(this.world, l, along, aheadBy(this.world, from, l, along)) ? 'junction' : 'ok';
  }

  /** Leaving a shop: turn round at its door, so the rider sets off facing back up the lane. */
  turnAtDoor(d: number): void {
    const k = this.legAt(d);
    const l = this.legs[k]!;
    if (!this.isShopLane(l.road) || l.reverse) return;
    this.turnAt(d, k);
  }

  /** Cut leg k at d and go back along it. */
  private turnAt(d: number, k: number): void {
    const l = this.legs[k]!;
    const along = l.beginM + d - l.startD;
    const legs = this.legs.slice(0, k).map(plainLeg);
    legs.push({ ...plainLeg(l), toM: along }, { road: l.road, reverse: !l.reverse, fromM: legLength(this.world, l) - along });
    this.legs = place(this.world, legs);
    this.extend(d, k + 2);
    this.cached = null;
    this.version++;
  }

  /** Turn round at d and head back the way you came. Returns true if it could. */
  turnRound(d: number): boolean {
    if (this.canTurn(d) !== 'ok') return false;
    const k = this.legAt(d);
    const l = this.legs[k]!;
    const before = this.legs.slice(0, k).map(plainLeg);
    if (k > 0 && this.legs[k - 1]!.toM != null && d - l.startD < 1) {
      // Turning back on the spot undoes the last turn.
      const prev = before[k - 1]!;
      delete prev.toM;
      this.legs = place(this.world, before);
      this.extend(d, k);
      this.cached = null;
      this.version++;
    } else {
      this.turnAt(d, k);
    }
    return true;
  }

  /**
   * Where the ride has followed courses: each run of legs that match a
   * course's legs in order. Only legs started before `upToD` count, and the
   * last section ends at `upToD`.
   */
  sections(upToD: number, courses: Course[] = [...this.world.courses, ...this.world.tracks]): CourseSection[] {
    const ridden = this.legs.filter((l) => l.startD < upToD);
    const out: CourseSection[] = [];
    for (const c of courses) {
      const n = c.legs.length;
      const offsets: number[] = [];
      let o = 0;
      for (const l of c.legs) {
        offsets.push(o);
        o += legLength(this.world, l);
      }
      let cur: CourseSection | null = null;
      let expect = -1;
      for (const l of ridden) {
        const i = c.legs.findIndex((x) => sameLeg(x, l));
        // A run carries on if this is the course's next leg (laps wrap round).
        if (cur && i === expect && l.beginM === 0) {
          cur.toM = Math.min(upToD, l.startD + l.lengthM);
          expect = l.toM == null ? (i + 1) % n : -2; // turning round leaves the course
          continue;
        }
        if (cur) out.push(cur);
        cur = null;
        if (i >= 0) {
          // Begun or turned round part way along: it joined the course there.
          cur = { courseId: c.id, fromM: l.startD, toM: Math.min(upToD, l.startD + l.lengthM), courseFromM: offsets[i]! + l.beginM };
          expect = l.toM == null ? (i + 1) % n : -2;
        }
      }
      if (cur) out.push(cur);
    }
    return out.sort((a, b) => a.fromM - b.fromM || b.toM - b.fromM - (a.toM - a.fromM));
  }

  /** Where in the world ride distance d is, for carrying on from there another day. */
  placeAt(d: number, at: number, rideId?: string): WorldPlace | null {
    const l = this.legs[this.legAt(d)]!;
    return normalisePlace({ v: 2, world: this.world.id, leg: { road: l.road, reverse: l.reverse }, alongM: l.beginM + d - l.startD, at, rideId });
  }

  /** Course distance on the starting course at ride distance d, or null when off it (always, on a free ride). */
  courseDistance(d: number): { courseD: number; sectionFromM: number } | null {
    if (!this.course) return null;
    for (const s of this.sections(d + 1e-6, [this.course]))
      if (s.fromM <= d && d <= s.toM + 1e-6) return { courseD: s.courseFromM + (d - s.fromM), sectionFromM: s.fromM };
    return null;
  }

  snapshot(d: number): NavSnapshot {
    const locked = this.locked();
    return {
      world: this.world.id,
      courseId: this.course?.id ?? null,
      legs: this.legs.map(plainLeg),
      onCourse: this.courseDistance(d) != null,
      junction: this.junction(d),
      shop: this.shop(d),
      ...(locked.length ? { locked } : {}),
    };
  }
}

/** Rebuild the ride road on another screen from a snapshot's legs. */
export function navRoute(nav: NavSnapshot): Route | null {
  const w = worldById(nav.world);
  if (!w || !nav.legs.length) return null;
  const c = nav.courseId == null ? null : w.courses.find((x) => x.id === nav.courseId);
  if (c === undefined) return null;
  try {
    return new WorldNav(w, c, nav.legs).route();
  } catch {
    return null;
  }
}
