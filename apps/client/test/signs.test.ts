import { describe, expect, it } from 'vitest';
import { endlessRoute, type ExplorationView, homeWorld, pathPose, RoadAccess, roadById, routePath, startingView, WorldNav } from '@wattska/core';
import { postShows } from '../src/views/chase/furniture.ts';

const w = homeWorld();

/** The signs passed on a ride, in the order the rider comes to them: any that's up and within a few metres. */
function passed(nav: WorldNav, toM: number, act: (d: number) => void = () => {}): number[] {
  const signs: number[] = [];
  let version = -1;
  let route = nav.route();
  let path = routePath(route);
  let at: { km: number; x: number; z: number }[] = [];
  for (let d = 0; d < toM; d += 4) {
    act(d);
    nav.update(d);
    if (nav.version !== version) {
      version = nav.version;
      route = nav.route();
      path = routePath(route);
      at = [];
      for (let km = 1; km * 1000 < route.lengthM; km++) at.push({ km, ...pathPose(route, path, km * 1000) });
    }
    const me = pathPose(route, path, d);
    for (const s of at) if (postShows(route, s.km * 1000, d) && Math.hypot(s.x - me.x, s.z - me.z) < 5 && signs.at(-1) !== s.km) signs.push(s.km);
  }
  return signs;
}

describe('km signs', () => {
  const coast = roadById(w, 'coast-road');
  const view: ExplorationView = { ...startingView(w), unlocked: ['coast-road'] };
  // The estuary road is locked, so at the harbour the only way is back.
  const toHarbour = (fromEndM: number) =>
    WorldNav.free({ v: 2, world: w.id, leg: { road: 'coast-road', reverse: coast.to !== 'harbour' }, alongM: Math.round(coast.lengthM - fromEndM), at: 0 }, new RoadAccess(w, view));

  it('come in order to a dead end and back, wherever they fall', () => {
    for (let m = 1300; m <= 2300; m += 100) {
      const signs = passed(toHarbour(m), 3900);
      expect(signs, `from ${m} m out`).toEqual([1, 2, 3]);
    }
  });

  it("come in order when the rider turns round by choice, and don't show the way back's before", () => {
    for (const at of [1100, 1500, 1950, 2050]) {
      const nav = toHarbour(4000);
      const signs = passed(nav, 3500, (d) => {
        if (d === Math.round(at / 4) * 4) expect(nav.turnRound(d)).toBe(true);
      });
      expect(signs, `turned at ${at} m`).toEqual([1, 2, 3]);
    }
  });

  it('show one way at a time out and back along a route of your own', () => {
    const points = Array.from({ length: 501 }, (_, i) => ({ d: i * 10, ele: 50 }));
    const r = endlessRoute({ id: 'own', name: 'Own', source: 'gpx', geo: false, loop: false, spacingM: 10, lengthM: 5000, points });
    const half = r.turnsBackAtM!;
    expect(postShows(r, half - 100, half - 500)).toBe(true);
    expect(postShows(r, half + 100, half - 500)).toBe(false);
    expect(postShows(r, half - 100, half + 50)).toBe(false);
    expect(postShows(r, half + 100, half + 50)).toBe(true);
    expect(postShows(r, half - 100, r.lengthM + 20)).toBe(true); // out again
  });
});
