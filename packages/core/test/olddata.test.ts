import { describe, expect, it } from 'vitest';
import { builtInWorld, coursesEver, currentRouteId, fillRouteIds, replacementCourse } from '../src/index.ts';

const w = builtInWorld();

describe('old data', () => {
  it('gives the route to offer for a saved id', () => {
    expect(currentRouteId('coast')).toBeNull();
    for (const c of w.courses) expect(currentRouteId(c.id)).toBe(c.id);
    for (const id of ['free-neutron-valley', 'r-0123456789ab', 'village-ring']) expect(currentRouteId(id)).toBe(id);
  });

  it('replaces every retired course with one that is offered, and never reuses its id', () => {
    for (const c of w.retired!) {
      const now = replacementCourse(w, c.id);
      expect(w.courses.map((x) => x.id)).toContain(now);
      expect(currentRouteId(c.id)).toBe(now);
    }
    const ids = coursesEver(w).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('fills in the route of a ride that only has its name, once', () => {
    const rides = [{ name: 'Loop' }, { name: 'Loop', routeId: 'kept' }, { name: 'Elsewhere' }, {}] as { name?: string; routeId?: string }[];
    const routes = [
      { id: 'first', name: 'Loop' },
      { id: 'second', name: 'Loop' },
    ];
    expect(fillRouteIds(rides, routes)).toBe(true);
    expect(rides.map((r) => r.routeId)).toEqual(['first', 'kept', undefined, undefined]);
    expect(fillRouteIds(rides, routes)).toBe(false);
  });
});
