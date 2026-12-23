/**
 * Reading data saved by older versions: everything that knows an old id or an
 * old shape is here, so the rest of the code only deals with today's.
 *
 * When a change needs a new id, and how long each of these is kept, is in
 * docs/world.md ("Old data"). Add to that table when adding one here.
 */
import { allWorlds, findCourse, innerRoad, legLength, type Course, type Leg, type World } from './world.ts';

// ------------------------------------------------------------ route and course ids

/** The standalone loops, removed on 15 Dec 2026 with nothing in their place. Rides on them keep their name and data. */
const REMOVED_ROUTES = new Set(['flat', 'rolling', 'climb', 'valley', 'coast', 'two-climbs', 'repeats', 'ramble']);

/** The course that took a retired one's place, or null if this one isn't retired. */
export function replacementCourse(world: World, id: string): string | null {
  return findCourse(world, id)?.replacedBy ?? null;
}

/** The route to offer for a saved id: itself, the course that replaced it, or null if it's gone for good. */
export function currentRouteId(id: string): string | null {
  if (REMOVED_ROUTES.has(id)) return null;
  for (const w of allWorlds()) {
    const now = replacementCourse(w, id);
    if (now) return now;
  }
  return id;
}

/** Every course a saved ride can name and be paid for: retired ones first, then those offered now. */
export function coursesEver(world: World): Course[] {
  return [...(world.retired ?? []), ...world.courses];
}

// ------------------------------------------------------------ saved places

/**
 * Where a place saved without `v` is now. Those were saved along the whole of a road, before the
 * village's ring road (15 Dec 2026) cut the roads into it in two: this finds the piece it's on.
 */
export function placeOnCutRoad(world: World, leg: Leg, alongM: number): { leg: Leg; alongM: number } {
  const inner = innerRoad(world, leg.road);
  if (!inner) return { leg, alongM };
  const road = world.roads.find((r) => r.id === leg.road)!;
  const near: Leg = { road: inner.id, reverse: leg.reverse };
  const innerFirst = (inner.to === road.from) !== leg.reverse;
  const [first, second] = innerFirst ? [near, leg] : [leg, near];
  const firstM = legLength(world, first);
  return alongM < firstM ? { leg: first, alongM } : { leg: second, alongM: alongM - firstM };
}

// ------------------------------------------------------------ saved rides

/**
 * Rides saved before 0.1.1 didn't record their route: match it by name, as route rides are named
 * after their route. Fills them in and says whether any changed.
 */
export function fillRouteIds(rides: { name?: string; routeId?: string }[], routes: readonly { id: string; name: string }[]): boolean {
  const byName = new Map<string, string>();
  for (const r of routes) if (!byName.has(r.name)) byName.set(r.name, r.id);
  let changed = false;
  for (const r of rides) {
    const id = !r.routeId && r.name ? byName.get(r.name) : undefined;
    if (!id) continue;
    r.routeId = id;
    changed = true;
  }
  return changed;
}
