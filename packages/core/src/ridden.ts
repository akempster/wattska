/**
 * Which roads of the world have been ridden, worked out from saved rides:
 * each ride lists the stretches of courses it followed (its sections), and
 * those are laid back onto the roads the courses are made of.
 */
import type { CourseSection } from './nav.ts';
import { coursesEver } from './olddata.ts';
import { roadById, type Course, type World } from './world.ts';

/** Stretches of a road, metres from its start, in order and not overlapping. */
export type Stretch = [fromM: number, toM: number];

export interface Ridden {
  /** By road id; roads never ridden are left out. */
  roads: Record<string, Stretch[]>;
  riddenM: number;
  totalM: number;
}

/** Roads worth exploring: a shop's lane isn't. */
const toExplore = (world: World) => world.roads.filter((r) => !r.shop);

/** How much of one world has been ridden, out of what's been ridden everywhere. */
export function riddenIn(world: World, all: Ridden): { riddenM: number; totalM: number } {
  const here = world.roads.flatMap((r) => all.roads[r.id] ?? []);
  return { riddenM: here.reduce((a, [x, y]) => a + y - x, 0), totalM: toExplore(world).reduce((a, r) => a + r.lengthM, 0) };
}

/** What's needed of a saved ride. */
export interface RiddenRide {
  routeId?: string;
  sections?: CourseSection[];
  distanceM: number;
}

/** Gaps shorter than this are rounding (sections are saved in whole metres), or a few metres at a junction. */
const JOIN_M = 5;

function merge(list: Stretch[], lengthM: number): Stretch[] {
  const out: Stretch[] = [];
  for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
    const last = out.at(-1);
    if (last && a <= last[1] + JOIN_M) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  for (const s of out) {
    if (s[0] < JOIN_M) s[0] = 0;
    if (s[1] > lengthM - JOIN_M) s[1] = lengthM;
  }
  return out.filter((s) => s[1] - s[0] > JOIN_M);
}

export function riddenRoads(world: World, rides: RiddenRide[]): Ridden {
  const courses = new Map<string, Course>([...coursesEver(world), ...world.tracks].map((c) => [c.id, c]));
  const lengths = new Map(world.roads.map((r) => [r.id, roadById(world, r.id).lengthM]));
  const found = new Map<string, Stretch[]>();
  /** `lengthM` metres along a course from `fromM` of it, going round again if it's longer. */
  const follow = (c: Course, fromM: number, lengthM: number) => {
    const around = c.legs.reduce((a, l) => a + lengths.get(l.road)!, 0);
    let at = fromM % around;
    let left = Math.min(lengthM, around);
    for (let i = 0; left > 0 && i < c.legs.length * 2 + 1; i++) {
      const leg = c.legs[i % c.legs.length]!;
      const len = lengths.get(leg.road)!;
      if (at >= len) {
        at -= len;
        continue;
      }
      const to = Math.min(len, at + left);
      const list = found.get(leg.road) ?? [];
      list.push(leg.reverse ? [len - to, len - at] : [at, to]);
      found.set(leg.road, list);
      left -= to - at;
      at = 0;
    }
  };
  for (const r of rides) {
    if (r.sections?.length) {
      for (const s of r.sections) {
        const c = courses.get(s.courseId);
        if (c) follow(c, s.courseFromM, Math.min(s.toM, r.distanceM || s.toM) - s.fromM);
      }
    } else {
      // Saved without sections: taken to have kept to its course, as for ghosts.
      const c = r.routeId ? courses.get(r.routeId) : undefined;
      if (c) follow(c, 0, r.distanceM);
    }
  }
  const roads: Record<string, Stretch[]> = {};
  let riddenM = 0;
  for (const [id, list] of found) {
    const m = merge(list, lengths.get(id)!);
    if (!m.length) continue;
    roads[id] = m;
    riddenM += m.reduce((a, [x, y]) => a + y - x, 0);
  }
  const totalM = toExplore(world).reduce((a, r) => a + lengths.get(r.id)!, 0);
  return { roads, riddenM, totalM };
}

/** The same over several worlds. Road ids are never shared, so they go in one list. */
export function riddenEverywhere(worlds: readonly World[], rides: RiddenRide[]): Ridden {
  const each = worlds.map((w) => riddenRoads(w, rides));
  return {
    roads: Object.assign({}, ...each.map((r) => r.roads)) as Ridden['roads'],
    riddenM: each.reduce((a, r) => a + r.riddenM, 0),
    totalM: each.reduce((a, r) => a + r.totalM, 0),
  };
}
