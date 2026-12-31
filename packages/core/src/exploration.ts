/**
 * Exploring a world: most of its roads start locked, and are opened with a
 * currency earned by riding (docs/world.md). What's unlocked is kept on the
 * server; what's been earned is worked out from the saved rides, so it can't
 * drift, and test rides never count.
 */
import { type BestBeaten, BestLedger } from './bests.ts';
import type { CareerRide } from './career.ts';
import type { CourseSection } from './nav.ts';
import { coursesEver, replacementCourse } from './olddata.ts';
import { riddenEverywhere, riddenRoads, type Ridden } from './ridden.ts';
import { findCourse, roadById, SHOP_LANE_M, type Course, type World } from './world.ts';

/** What the currency is called. Only here: code and saved data say "currency", so it can be renamed. */
export const CURRENCY = { one: 'Gel', many: 'Gels' } as const;
export const fmtCurrency = (n: number): string => `${Math.round(n)} ${Math.round(n) === 1 ? CURRENCY.one : CURRENCY.many}`;

const INNER = /-end$/;
/** What's unlocked together: a road and the piece of it inside the ring road are one. Null for ring roads, which are always open. */
export function roadKey(world: World, road: string): string | null {
  const r = roadById(world, road);
  return r.ringOf || r.shop ? null : road.replace(INNER, '');
}

/** Roads that can be unlocked, by key. */
export const lockableRoads = (world: World): string[] => [...new Set(world.roads.map((r) => roadKey(world, r.id)))].filter((k): k is string => !!k && !world.startRoads.includes(k));

/** Saved state of one rider's exploring, in every world: road ids are never shared, and there's one pocket of currency. */
export interface Exploration {
  v: 1;
  /** When exploring began (epoch ms): only rides started after it earn anything. */
  since: number;
  unlocked: { road: string; cost: number; at: number }[];
  /** The rider turned locking off. */
  openAll: boolean;
}

export const newExploration = (now: number): Exploration => ({ v: 1, since: now, unlocked: [], openAll: false });

export function normaliseExploration(raw: unknown, worlds: readonly World[]): Exploration | null {
  const r = raw as Partial<Exploration> | null;
  if (!r || typeof r !== 'object' || typeof r.since !== 'number' || !Number.isFinite(r.since)) return null;
  const can = worlds.flatMap(lockableRoads);
  const seen = new Set<string>();
  const unlocked = (Array.isArray(r.unlocked) ? r.unlocked : []).filter(
    (u) => !!u && can.includes(u.road) && !seen.has(u.road) && !!seen.add(u.road) && Number.isFinite(u.cost) && u.cost >= 0 && Number.isFinite(u.at),
  );
  return { v: 1, since: r.since, unlocked: unlocked.map((u) => ({ road: u.road, cost: u.cost, at: u.at })), openAll: r.openAll === true };
}

// ------------------------------------------------------------- earning

const climbOf = (pts: { ele: number }[]) => pts.slice(1).reduce((a, p, i) => a + Math.max(0, p.ele - pts[i]!.ele), 0);

function courseSize(world: World, c: Course): { lengthM: number; climbM: number } {
  let lengthM = 0;
  let climbM = 0;
  for (const l of c.legs) {
    const r = roadById(world, l.road);
    lengthM += r.lengthM;
    climbM += climbOf(l.reverse ? [...r.pts].reverse() : r.pts);
  }
  return { lengthM, climbM };
}

export const courseLength = (world: World, c: Course): number => c.legs.reduce((a, l) => a + roadById(world, l.road).lengthM, 0);

/** For completing a course the first time; the other way round earns half that. */
export function firstReward(world: World, c: Course): number {
  const { lengthM, climbM } = courseSize(world, c);
  const full = (lengthM / 1000) * 8 + climbM / 5;
  return Math.round(c.id.endsWith('-reverse') ? full / 2 : full);
}

/** A little for every ride: distance and climbing. */
export const rideReward = (distanceM: number, ascentM: number): number => Math.round((distanceM / 1000) * 2 + ascentM / 25);

export interface EarningRide extends Pick<CareerRide, 'curve' | 'facts' | 'tzMin'> {
  id: string;
  startedAt: number;
  distanceM: number;
  ascentM: number;
  sections?: CourseSection[];
}

export interface RideEarning {
  id: string;
  ride: number;
  firsts: { course: string; name: string; amount: number }[];
  /** Personal bests it was paid for. */
  bests: BestBeaten[];
  total: number;
}

/** All the way round a course in one go, from wherever on it you joined. */
export function roundOnce(sections: readonly CourseSection[] | undefined, distanceM: number, courseId: string, lengthM: number): boolean {
  // A detour down a shop's lane and back splits a course into two stretches, one carrying on where
  // the other left off: those count as one go.
  let run = 0;
  let last: CourseSection | null = null;
  for (const s of (sections ?? []).filter((x) => x.courseId === courseId).sort((a, b) => a.fromM - b.fromM)) {
    const len = Math.min(s.toM, distanceM) - s.fromM;
    const carriesOn = !!last && s.fromM - last.toM <= detourM() && Math.abs(((last.courseFromM + last.toM - last.fromM) % lengthM) - (s.courseFromM % lengthM)) < 2;
    run = carriesOn ? run + len : len;
    if (run >= lengthM * 0.99) return true;
    last = s;
  }
  return false;
}

/** The most riding between two stretches of a course that still makes them one go: down a shop's lane and back. */
const detourM = () => 2 * SHOP_LANE_M + 40; // when asked: modules here load each other in a circle

/** What each ride earned, oldest first. */
export function earnings(worlds: readonly World[], rides: EarningRide[], since: number): RideEarning[] {
  const done = new Set<string>();
  // Old rides of a retired course still earn what they did, and count for the course that replaced it.
  const all = worlds.flatMap((world) => coursesEver(world).map((c) => ({ c, world, lengthM: courseSize(world, c).lengthM })));
  // Rides from before exploring began earn nothing, but still set the bests to beat.
  const ledger = new BestLedger();
  return [...rides]
    .sort((a, b) => a.startedAt - b.startedAt)
    .flatMap((r) => {
      const bests = ledger.ride(r).filter((b) => b.amount > 0);
      if (r.startedAt < since) return [];
      const firsts: RideEarning['firsts'] = [];
      for (const { c, world, lengthM } of all) {
        if (done.has(c.id) || (c.replacedBy && done.has(c.replacedBy))) continue;
        if (!roundOnce(r.sections, r.distanceM, c.id, lengthM)) continue;
        done.add(c.id);
        if (c.replacedBy) done.add(c.replacedBy);
        firsts.push({ course: c.id, name: c.name, amount: firstReward(world, c) });
      }
      const ride = rideReward(r.distanceM, r.ascentM);
      return [{ id: r.id, ride, firsts, bests, total: ride + [...firsts, ...bests].reduce((a, f) => a + f.amount, 0) }];
    });
}

/** Gels credited during a ride: a first time round a course, and the ride's own share so far. */
export interface GelAward {
  firsts: RideEarning['firsts'];
  ride: number;
  total: number;
}

/**
 * Earning during a ride, so Gels can be seen and spent before it's saved. A first time round a
 * course is credited as soon as it's done; the little every ride earns is credited at every
 * junction passed (on a course or not), on turning round, and at the end of each lap. The server
 * works out the same from the saved ride, which only ever comes to as much or a little more.
 */
export class RideEarner {
  private readonly world: World | null;
  private readonly done: Set<string>;
  private readonly size: Map<string, number>;
  private leg = 0;
  private laps = 0;
  private rideCredited = 0;
  /** Credited so far on this ride. */
  total = 0;

  /** `world`: the one being ridden, or null on the rider's own route. `done`: courses already earned a first time round for (ExplorationView.done). */
  constructor(world: World | null, done: readonly string[]) {
    this.world = world;
    this.done = new Set(done);
    this.size = new Map(world?.courses.map((c) => [c.id, courseSize(world, c).lengthM]));
  }

  /** Call as the ride goes (a few times a second is plenty). `leg`: which road of the ride they're on (WorldNav.legAt); `laps`: laps finished. Returns what's newly credited, if anything. */
  update(p: { sections: readonly CourseSection[]; distanceM: number; ascentM: number; leg: number; laps: number }): GelAward | null {
    const firsts: RideEarning['firsts'] = [];
    for (const c of this.world?.courses ?? []) {
      if (this.done.has(c.id) || !roundOnce(p.sections, p.distanceM, c.id, this.size.get(c.id)!)) continue;
      this.done.add(c.id);
      firsts.push({ course: c.id, name: c.name, amount: firstReward(this.world!, c) });
    }
    // Any other road: turning straight back again goes to the one before.
    const checkpoint = firsts.length > 0 || p.leg !== this.leg || p.laps > this.laps;
    this.leg = p.leg;
    this.laps = Math.max(this.laps, p.laps);
    if (!checkpoint) return null;
    // Rounded down, so the ride never shows more than it will be paid when saved.
    const ride = Math.max(0, Math.floor((p.distanceM / 1000) * 2 + p.ascentM / 25) - this.rideCredited);
    this.rideCredited += ride;
    const total = ride + firsts.reduce((a, f) => a + f.amount, 0);
    if (!total) return null;
    this.total += total;
    return { firsts, ride, total };
  }
}

// ------------------------------------------------------------ spending

/** Each road unlocked makes the next this much dearer. */
const DEARER = 0.15;

/** What a road costs after `bought` others: length, climbing and appeal. */
export function roadPrice(world: World, key: string, bought: number): number {
  const parts = world.roads.filter((r) => roadKey(world, r.id) === key);
  const lengthM = parts.reduce((a, r) => a + r.lengthM, 0);
  const climbM = parts.reduce((a, r) => a + Math.max(climbOf(r.pts), climbOf([...r.pts].reverse())), 0);
  const base = ((lengthM / 1000) * 20 + climbM / 3.5) * (world.appeal[key] ?? 1);
  return Math.round((base * (1 + DEARER * bought)) / 5) * 5;
}

/** Everything a client needs: sent by the server, and kept on the device for when it's offline. */
export interface ExplorationView {
  since: number;
  openAll: boolean;
  /** Keys of unlocked roads. */
  unlocked: string[];
  earned: number;
  spent: number;
  balance: number;
  /** Courses whose first time round has been earned (so a ride knows which would still pay it). */
  done: string[];
  /** Roads explored: ridden since exploring began (ever, with everything unlocked). */
  ridden: Ridden;
}

export function explorationView(worlds: readonly World[], s: Exploration, rides: EarningRide[], allRides: { routeId?: string; sections?: CourseSection[]; distanceM: number; startedAt: number }[]): ExplorationView {
  const each = earnings(worlds, rides, s.since);
  const earned = each.reduce((a, e) => a + e.total, 0);
  const spent = s.unlocked.reduce((a, u) => a + u.cost, 0);
  return {
    since: s.since,
    openAll: s.openAll,
    unlocked: s.unlocked.map((u) => u.road),
    earned,
    spent,
    // A deleted ride can leave less earned than spent.
    balance: Math.max(0, earned - spent),
    // A retired course done counts for the one that replaced it.
    done: each.flatMap((e) =>
      e.firsts.flatMap((f) => {
        const now = worlds.map((w) => replacementCourse(w, f.course)).find((id) => id);
        return now ? [f.course, now] : [f.course];
      }),
    ),
    ridden: riddenEverywhere(worlds, s.openAll ? allRides : allRides.filter((r) => r.startedAt >= s.since)),
  };
}

type Opened = Pick<ExplorationView, 'openAll' | 'unlocked'>;

export function isRoadOpen(world: World, v: Opened, road: string): boolean {
  if (v.openAll) return true;
  const k = roadKey(world, road);
  return k == null || world.startRoads.includes(k) || v.unlocked.includes(k);
}

/** Keys of the roads a course still needs, in the order ridden. Empty: it's open. */
export function missingRoads(world: World, v: Opened, courseId: string): string[] {
  const c = world.courses.find((x) => x.id === courseId);
  if (!c) return [];
  return [...new Set(c.legs.filter((l) => !isRoadOpen(world, v, l.road)).map((l) => roadKey(world, l.road)!))];
}

/** What unlocking these roads one after another comes to. */
export const priceOfAll = (world: World, v: Opened, roads: string[]): number => roads.reduce((a, r, i) => a + roadPrice(world, r, v.unlocked.length + i), 0);

/** The rider's own routes open with the second region, which isn't built yet (NEU-17). */
export const ownRoutesOpen = (v: Pick<ExplorationView, 'openAll'>): boolean => v.openAll;

/** A road bought during a ride. */
export interface Unlock {
  /** Its key (roadKey). */
  road: string;
  price: number;
}

/** Which roads a ride may take, what the others cost, and what's been bought on the way. */
export class RoadAccess {
  private readonly opened = new Set<string>();
  private spent = 0;
  private earned = 0;
  private readonly world: World;
  private readonly view: ExplorationView;
  private readonly free: boolean;

  /** `free`: a test ride, which can open any road and spends nothing. */
  constructor(world: World, view: ExplorationView, free = false) {
    this.world = world;
    this.view = view;
    this.free = free;
  }

  isOpen(road: string): boolean {
    return isRoadOpen(this.world, this.view, road) || this.opened.has(roadKey(this.world, road)!);
  }

  price(road: string): number {
    return roadPrice(this.world, roadKey(this.world, road)!, this.view.unlocked.length + this.opened.size);
  }

  canAfford(road: string): boolean {
    return this.free || this.price(road) <= this.view.balance + this.earned - this.spent;
  }

  /** Gels earned on this ride so far can be spent on it too. */
  earn(n: number): void {
    this.earned += n;
  }

  /** Open a locked road, paying for it. Null if it was open already. */
  unlock(road: string): Unlock | null {
    if (this.isOpen(road)) return null;
    const price = this.price(road);
    const key = roadKey(this.world, road)!;
    this.opened.add(key);
    if (!this.free) this.spent += price;
    return { road: key, price };
  }
}

/** Nothing unlocked or ridden yet: only a world's starting roads. */
export const startingView = (world: World): ExplorationView => ({ since: 0, openAll: false, unlocked: [], earned: 0, spent: 0, balance: 0, done: [], ridden: riddenRoads(world, []) });

// ---------------------------------------------------------- seen so far

/** One square of the explored grid (m), how far riding clears the mist to each side, and over how much it thins out. */
const CELL_M = 50;
const CLEAR_M = 350;
const EDGE_M = 350;
/** Round a rider on their first time along a road it opens up only this much, and further once the ride is saved. */
const RIDER_CLEAR_M = 90;
const RIDER_EDGE_M = 260;
/** A course ridden all the way round clears everything inside its loop, and this far out round it. */
const DONE_CLEAR_M = 700;
const DONE_EDGE_M = 500;
/** Clear a spot this often along a road (m). */
const STEP_M = 100;
/** And this often under the rider, so it rolls back smoothly. */
const RIDE_STEP_M = 25;

/** How much of the world has been seen, as a grid from above: 0 is mist, 255 is clear. */
export class ExploredGrid {
  readonly x0: number;
  readonly z0: number;
  readonly cellM = CELL_M;
  readonly w: number;
  readonly h: number;
  readonly cells: Uint8Array;
  /** Goes up whenever something clears. */
  version = 0;
  private rideD = 0;

  /** `done`: courses ridden all the way round (ExplorationView.done), whose whole area clears. */
  constructor(world: World, ridden: Ridden, done: readonly string[] = []) {
    const pad = DONE_CLEAR_M + DONE_EDGE_M + CELL_M;
    const all = world.roads.flatMap((r) => r.pts);
    this.x0 = Math.min(...all.map((p) => p.x)) - pad;
    this.z0 = Math.min(...all.map((p) => p.z)) - pad;
    this.w = Math.ceil((Math.max(...all.map((p) => p.x)) + pad - this.x0) / CELL_M);
    this.h = Math.ceil((Math.max(...all.map((p) => p.z)) + pad - this.z0) / CELL_M);
    this.cells = new Uint8Array(this.w * this.h);
    for (const [road, parts] of Object.entries(ridden.roads)) {
      const r = world.roads.find((x) => x.id === road);
      if (!r) continue; // a newer server's road
      let s = 0;
      let next = -Infinity;
      r.pts.forEach((p, i) => {
        if (i) s += Math.hypot(p.x - r.pts[i - 1]!.x, p.z - r.pts[i - 1]!.z);
        if (s < next || !parts.some(([a, b]) => s >= a - 1 && s <= b + 1)) return;
        this.clear(p.x, p.z);
        next = s + STEP_M;
      });
    }
    for (const id of new Set(done)) this.clearCourse(world, id);
  }

  /** A course ridden all the way round: its loop and the country round it clear. */
  clearCourse(world: World, id: string): void {
    const course = findCourse(world, id);
    if (!course) return; // a newer server's course
    const ring = course.legs.flatMap((l) => {
      const r = world.roads.find((x) => x.id === l.road);
      return !r ? [] : l.reverse ? [...r.pts].reverse() : r.pts;
    });
    if (ring.length < 3) return;
    // Inside the loop: a cell is in if its centre is (even-odd rule).
    for (let j = 0; j < this.h; j++) {
      const z = this.z0 + (j + 0.5) * CELL_M;
      const cross: number[] = [];
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]!;
        const b = ring[(k + 1) % ring.length]!;
        if (a.z > z !== b.z > z) cross.push(a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x));
      }
      cross.sort((p, q) => p - q);
      for (let c = 0; c + 1 < cross.length; c += 2)
        for (let i = Math.max(0, Math.ceil((cross[c]! - this.x0) / CELL_M - 0.5)); i < this.w && this.x0 + (i + 0.5) * CELL_M < cross[c + 1]!; i++) this.cells[j * this.w + i] = 255;
    }
    this.version++;
    // And out round it, wider than a road ridden on its own.
    let last: { x: number; z: number } | null = null;
    for (const p of ring) {
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < STEP_M) continue;
      this.clear(p.x, p.z, DONE_CLEAR_M, DONE_EDGE_M);
      last = p;
    }
  }

  /** The mist lifts round a point. */
  clear(x: number, z: number, clearM = CLEAR_M, edgeM = EDGE_M): void {
    const reach = clearM + edgeM;
    const i0 = Math.max(0, Math.floor((x - reach - this.x0) / CELL_M));
    const i1 = Math.min(this.w - 1, Math.ceil((x + reach - this.x0) / CELL_M));
    const j0 = Math.max(0, Math.floor((z - reach - this.z0) / CELL_M));
    const j1 = Math.min(this.h - 1, Math.ceil((z + reach - this.z0) / CELL_M));
    let changed = false;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(this.x0 + (i + 0.5) * CELL_M - x, this.z0 + (j + 0.5) * CELL_M - z);
        const v = Math.round(255 * Math.max(0, Math.min(1, (reach - d) / edgeM)));
        const k = j * this.w + i;
        if (v > this.cells[k]!) {
          this.cells[k] = v;
          changed = true;
        }
      }
    if (changed) this.version++;
  }

  /** Clear along the ride so far. `at` gives the ground position at a ride distance. */
  rideTo(d: number, at: (d: number) => { x: number; z: number }): void {
    for (; this.rideD <= d; this.rideD += RIDE_STEP_M) {
      const p = at(this.rideD);
      this.clear(p.x, p.z, RIDER_CLEAR_M, RIDER_EDGE_M);
    }
  }

  /** 0 (mist) to 1 (clear) at a point. */
  seen(x: number, z: number): number {
    const i = Math.floor((x - this.x0) / CELL_M);
    const j = Math.floor((z - this.z0) / CELL_M);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? 0 : this.cells[j * this.w + i]! / 255;
  }
}
