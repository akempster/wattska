import { describe, expect, it } from 'vitest';
import { builtInWorld, DEFAULT_PROFILE, describePlace, elevationAt, freeRideId, legPoints, navRoute, normalisePlace, courseDirection, isReversed, turnedRound, villageStart, RideEngine, routePath, WorldNav, type Route, type WorldPlace } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const world = builtInWorld();
const course = (id: string) => world.courses.find((c) => c.id === id)!;
const route = (id: string): Route => allRoutes().find((r) => r.id === id)!;

describe('world navigation', () => {
  it('plans the course ahead and keeps planning as you ride', () => {
    const nav = new WorldNav(world, course('valley-river'));
    expect(nav.legList[0]!.road).toBe('mill-lane');
    nav.update(3000);
    expect(nav.legList.map((l) => l.road).slice(0, 2)).toEqual(['mill-lane', 'estuary-road']);
    const r0 = nav.route();
    expect(r0.lengthM).toBeGreaterThan(3000);
    expect(nav.update(r0.lengthM - 1000)).toBe(true);
    expect(nav.route().lengthM).toBeGreaterThan(r0.lengthM);
    // Laps wrap round: the plan carries on with the course's first leg.
    nav.update(25_000);
    const roads = nav.legList.map((l) => l.road);
    expect(roads.slice(0, 5)).toEqual(['mill-lane', 'estuary-road', 'coast-road', 'willow-lane', 'mill-lane']);
  });

  it('offers the ways on at a junction, left to right, with the course marked', () => {
    const nav = new WorldNav(world, course('valley-pass'));
    const first = nav.legList[0]!; // Old drove to Beeches
    const before = first.lengthM - 100;
    const j = nav.junction(before)!;
    expect(j.name).toBe('Beeches');
    expect(j.options.length).toBe(2); // West ramp, Beech hill (no U-turn)
    for (let i = 1; i < j.options.length; i++) expect(j.options[i]!.turn).toBeGreaterThan(j.options[i - 1]!.turn);
    expect(j.options[j.choice]!.course).toBe(true);
    expect(nav.junction(first.lengthM - 1000)).toBeNull();
  });

  it('re-plans after a different choice, and tracks course sections', () => {
    const nav = new WorldNav(world, course('valley-pass'));
    const first = nav.legList[0]!;
    const d = first.lengthM - 100;
    const j = nav.junction(d)!;
    const other = j.choice === 0 ? 1 : -1;
    expect(nav.choose(d, other as 1 | -1)).toBe(true);
    expect(nav.legList[1]!.road).toBe('beech-hill');
    expect(nav.junction(d)!.options[nav.junction(d)!.choice]!.course).toBe(false);
    // Ride on past the junction: the starting course's section ends there.
    const past = first.lengthM + 500;
    expect(nav.courseDistance(d)).not.toBeNull();
    expect(nav.courseDistance(past)).toBeNull();
    const secs = nav.sections(past);
    const pass = secs.filter((s) => s.courseId === 'valley-pass');
    expect(pass).toHaveLength(1);
    expect(pass[0]!.toM).toBeCloseTo(first.lengthM, 0);
    // Old drove then Beech hill is the start of the Beech hill course too.
    const beech = secs.find((s) => s.courseId === 'valley-beeches')!;
    expect(beech.fromM).toBe(0);
    expect(beech.courseFromM).toBe(0);
  });

  it('rebuilds the same ride road on another screen', () => {
    const nav = new WorldNav(world, course('valley-orchard'));
    nav.update(5000);
    const snap = nav.snapshot(100);
    const again = navRoute(snap)!;
    expect(again.lengthM).toBeCloseTo(nav.route().lengthM, 3);
    expect(again.points.length).toBe(nav.route().points.length);
  });
});

describe('riding a course in the world', () => {
  const ride = (eng: RideEngine, fromS: number, toS: number, w = 300) => {
    for (let t = fromS * 10; t <= toS * 10; t++) {
      eng.pushTelemetry({ powerW: w, cadenceRpm: 90 }, t * 100);
      eng.tick(t * 100);
    }
  };

  it('rides through junctions on the course, with ghosts and one section', () => {
    const eng = new RideEngine({ route: route('valley-orchard'), profile: DEFAULT_PROFILE });
    expect(eng.nav).not.toBeNull();
    expect(eng.routeId).toBe('valley-orchard');
    eng.ghosts = [eng.paceBot(150)];
    eng.start(0);
    ride(eng, 0, 900);
    const s = eng.snapshot(900_000);
    expect(s.routeId).toBe('valley-orchard');
    expect(s.distanceM).toBeGreaterThan(5000);
    expect(s.nav?.onCourse).toBe(true);
    expect(s.ghosts).toHaveLength(1);
    expect(s.ghosts[0]!.distanceM).toBeLessThan(s.distanceM); // 150 W bot behind a 300 W rider
    const rec = eng.finish(900_000);
    expect(rec.sections?.filter((x) => x.courseId === 'valley-orchard')).toHaveLength(1);
  });

  it('turns off at a junction with Left/Right and hides the ghosts there', () => {
    const eng = new RideEngine({ route: route('valley-pass'), profile: DEFAULT_PROFILE });
    eng.ghosts = [eng.paceBot(150)];
    eng.start(0);
    const first = eng.nav!.legList[0]!;
    let t = 0;
    while (eng.distanceM < first.lengthM - 200) {
      t++;
      eng.pushTelemetry({ powerW: 300, cadenceRpm: 90 }, t * 100);
      eng.tick(t * 100);
    }
    const j = eng.snapshot(t * 100).nav!.junction!;
    expect(j).not.toBeNull();
    expect(eng.steer(j.choice === 0 ? 1 : -1)).toBe(true);
    const lane = eng.lane;
    for (let k = 0; k < 1200; k++) {
      t++;
      eng.pushTelemetry({ powerW: 300, cadenceRpm: 90 }, t * 100);
      eng.tick(t * 100);
    }
    expect(eng.lane).toBe(lane); // the junction choice didn't move lanes
    const s = eng.snapshot(t * 100);
    expect(s.nav!.legs[1]!.road).toBe('beech-hill');
    expect(s.nav!.onCourse).toBe(false);
    expect(s.ghosts).toHaveLength(0);
    expect(s.distanceM).toBeGreaterThan(first.lengthM);
  });

  it('takes a junction turn wide, through the inside at the apex, and wide again', () => {
    const eng = new RideEngine({ route: route('valley-pass'), profile: DEFAULT_PROFILE });
    eng.start(0);
    // Ride on to 300 m before the first turn sharp enough to matter (the road is planned 3 km ahead).
    let t = 0;
    const turnAhead = () => {
      const x = eng.nav!.turnNear(eng.distanceM + 300, 50);
      return x && Math.abs(x.turn) > 0.6 && x.atD > eng.distanceM ? x : null;
    };
    while (!turnAhead() && t < 40_000) {
      t++;
      eng.pushTelemetry({ powerW: 250, cadenceRpm: 90 }, t * 100);
      eng.tick(t * 100);
    }
    const at = turnAhead()!;
    expect(at).not.toBeNull();
    const inside = Math.sign(at.turn);
    const seen: { rel: number; side: number }[] = [];
    while (eng.distanceM < at.atD + 150) {
      t++;
      eng.pushTelemetry({ powerW: 250, cadenceRpm: 90 }, t * 100);
      eng.tick(t * 100);
      if (t % 5 === 0 && eng.distanceM > at.atD - 200) seen.push({ rel: eng.distanceM - at.atD, side: eng.lateralM * inside });
    }
    const near = (r: number) => seen.reduce((a, b) => (Math.abs(b.rel - r) < Math.abs(a.rel - r) ? b : a)).side;
    const before = Math.min(...seen.filter((x) => x.rel < -40 && x.rel > -100).map((x) => x.side));
    const apex = Math.max(...seen.filter((x) => Math.abs(x.rel) < 30).map((x) => x.side));
    expect(before).toBeLessThan(-1.5); // out wide
    expect(apex).toBeGreaterThan(1); // on the inside
    expect(near(90)).toBeLessThan(apex); // heading back out
  });

  it('leaves other routes alone', () => {
    const eng = new RideEngine({ route: route('rolling'), profile: DEFAULT_PROFILE });
    expect(eng.nav).toBeNull();
    expect(eng.route.id).toBe('rolling');
  });
});

describe('the road ahead growing', () => {
  /** Ground position at distance d along a world route. */
  const xz = (route: Route, d: number): [number, number] => {
    const p = routePath(route);
    const i = Math.min(route.points.length - 2, Math.floor(d / route.spacingM!));
    const f = d / route.spacingM! - i;
    return [p.x[i]! + (p.x[i + 1]! - p.x[i]!) * f, p.z[i]! + (p.z[i + 1]! - p.z[i]!) * f];
  };

  // Each new leg rounds the corner at the end of the last one. That used to re-stretch the
  // whole leg, so the rider jumped up to ~30 m along the road without moving.
  it("doesn't move the rider when the next leg is planned", () => {
    for (const id of ['valley-river', 'valley-orchard', 'valley-grand']) {
      const nav = WorldNav.forRoute(allRoutes().find((r) => r.id === id)!)!;
      let route = nav.route();
      let extensions = 0;
      for (let d = 0; d < 45_000; d += 5) {
        if (!nav.update(d)) continue;
        const next = nav.route();
        const [a, b] = xz(route, d);
        const [c, e] = xz(next, d);
        expect(Math.hypot(a - c, b - e), `${id} at ${d} m`).toBeLessThan(0.3);
        route = next;
        extensions++;
      }
      expect(extensions).toBeGreaterThan(3);
    }
  });
});

describe('start/finish line', () => {
  const ride = (routeId: string, toM: number, loop = true) => {
    const r = allRoutes().find((x) => x.id === routeId)!;
    const eng = new RideEngine({ route: loop ? r : { ...r, loop: false }, profile: DEFAULT_PROFILE });
    eng.start(0);
    let t = 0;
    while (eng.distanceM < toM) {
      t += 100;
      eng.pushTelemetry({ powerW: 400, cadenceRpm: 90 }, t);
      eng.tick(t);
    }
    return { eng, t };
  };

  it('laps at the line on a plain loop and counts down to it', () => {
    const { eng, t } = ride('flat', 10_000 + 500);
    const lenM = eng.route.lengthM;
    expect(eng.distanceM).toBeGreaterThan(lenM);
    const s = eng.snapshot(t);
    expect(s.finish?.lap).toBe(2);
    expect(s.finish?.toM).toBeCloseTo(2 * lenM - eng.distanceM, 0);
    expect(s.finish?.lastLapS).toBeGreaterThan(60);
    const rec = eng.finish(t);
    expect(rec.laps.filter((l) => l.trigger === 'position')).toHaveLength(1);
  });

  it('on a world course, marks the line where the course comes round again and laps there', () => {
    const { eng, t } = ride('valley-orchard', 13_500);
    const lines = eng.route.lapLinesM!;
    expect(lines[0]).toBe(0);
    expect(lines[1]).toBeGreaterThan(12_000);
    expect(lines[1]).toBeLessThan(13_500);
    const s = eng.snapshot(t);
    expect(s.finish?.lap).toBe(2);
    expect(eng.finish(t).laps.filter((l) => l.trigger === 'position')).toHaveLength(1);
  });

  it('has no line on a point-to-point route', () => {
    const { eng, t } = ride('climb', 500, false);
    expect(eng.snapshot(t).finish).toBeNull();
  });
});

describe('free ride', () => {
  const at = (road: string, alongM: number, reverse = false): WorldPlace => ({ world: world.id, leg: { road, reverse }, alongM, at: 1000 });
  const freeRoute = () => route(freeRideId(world));
  const rideTo = (nav: WorldNav, toM: number, id?: string) => {
    const eng = new RideEngine({ route: freeRoute(), profile: DEFAULT_PROFILE, nav, id });
    eng.start(0);
    let t = 0;
    while (eng.distanceM < toM) {
      t += 100;
      eng.pushTelemetry({ powerW: 300, cadenceRpm: 90 }, t);
      eng.tick(t);
    }
    return { eng, t };
  };

  it('starts where it is told, with ride distance from 0', () => {
    for (const reverse of [false, true]) {
      const nav = WorldNav.free(at('willow-lane', 2300, reverse));
      const r = nav.route();
      const pts = legPoints(world, { road: 'willow-lane', reverse });
      let s = 0;
      let i = 1;
      for (; i < pts.length && s < 2300; i++) s += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z);
      expect(r.points[0]!.d).toBe(0);
      expect(Math.hypot(r.points[0]!.x! - pts[i - 1]!.x, r.points[0]!.z! - pts[i - 1]!.z)).toBeLessThan(12);
      expect(r.lengthM).toBeGreaterThan(2900);
      for (let k = 1; k < r.points.length; k++) expect(r.points[k]!.d - r.points[k - 1]!.d).toBeCloseTo(10, 6);
    }
  });

  it('goes straight on at a junction, and Left/Right still choose', () => {
    const nav = WorldNav.free(at('old-drove', 100));
    const end = nav.legList[0]!.lengthM - 100;
    nav.update(end - 50);
    const j = nav.junction(end - 50)!;
    expect(j.atD).toBeCloseTo(end, 3);
    expect(j.options.every((o) => !o.course)).toBe(true);
    const straightest = Math.min(...j.options.map((o) => Math.abs(o.turn)));
    expect(Math.abs(j.options[j.choice]!.turn)).toBe(straightest);
    const before = nav.legList[1]!.road;
    expect(nav.choose(end - 50, j.choice === 0 ? 1 : -1)).toBe(true);
    expect(nav.legList[1]!.road).not.toBe(before);
    expect(nav.legList[1]!.startD).toBeCloseTo(end, 3);
    expect(nav.courseDistance(10)).toBeNull();
  });

  it('carries on exactly where the last ride stopped', () => {
    const { eng, t } = rideTo(WorldNav.free(at('willow-lane', 3000)), 2500, 'ride-a');
    const rec = eng.finish(t);
    expect(rec.routeId).toBe(freeRideId(world));
    expect(rec.place).toMatchObject({ world: world.id, rideId: 'ride-a', at: t });
    const next = WorldNav.free(rec.place).route();
    expect(next.points[0]!.ele).toBeCloseTo(elevationAt(eng.route, eng.distanceM), 0);
    const k = Math.round(eng.distanceM / 10);
    expect(Math.hypot(next.points[0]!.x! - eng.route.points[k]!.x!, next.points[0]!.z! - eng.route.points[k]!.z!)).toBeLessThan(12);
    // A course ride leaves the journey where it was.
    const c = new RideEngine({ route: route('valley-river'), profile: DEFAULT_PROFILE });
    c.start(0);
    expect(c.finish(1000).place).toBeUndefined();
  });

  it('files the stretches that follow courses, from where they were joined', () => {
    const nav = WorldNav.free(at('willow-lane', 3000));
    const first = nav.legList[0]!;
    const s = nav.sections(500).find((x) => x.courseId === 'valley-river')!;
    expect(s.fromM).toBe(0);
    const before = ['mill-lane', 'estuary-road', 'coast-road'].reduce((a, r) => a + new WorldNav(world, null, [{ road: r, reverse: false }]).legList[0]!.lengthM, 0);
    expect(s.courseFromM).toBeCloseTo(before + 3000, 0);
    expect(first.startD).toBe(-3000);
  });

  it('laps at the village line, with none behind the start', () => {
    expect(WorldNav.free().route().lapLinesM![0]).toBe(0);
    for (const l of WorldNav.free(at('mill-lane', 500)).route().lapLinesM!) expect(l).toBeGreaterThan(0);
  });

  it('is the same road on a watch screen', () => {
    const nav = WorldNav.free(at('coast-road', 1234, true));
    const snap = JSON.parse(JSON.stringify(nav.snapshot(0)));
    expect(snap.courseId).toBeNull();
    expect(navRoute(snap)!.points).toEqual(nav.route().points);
  });

  it('checks places, keeps them off the very end of a road, and describes them', () => {
    expect(normalisePlace(null)).toBeNull();
    expect(normalisePlace({ ...at('willow-lane', 1), world: 'elsewhere' })).toBeNull();
    expect(normalisePlace(at('no-such-road', 1))).toBeNull();
    expect(normalisePlace({ ...at('willow-lane', 1), alongM: NaN })).toBeNull();
    const end = normalisePlace(at('willow-lane', 1e9))!;
    const len = new WorldNav(world, null, [end.leg]).legList[0]!.lengthM;
    expect(len - end.alongM).toBeGreaterThan(25);
    expect(WorldNav.free(end).junction(0)).not.toBeNull();
    expect(describePlace(at('willow-lane', 2300))).toBe('Willow lane, 2.3 km past Willows, heading for Village');
    expect(describePlace(at('willow-lane', 2300, true))).toBe('Willow lane, 2.3 km past Village, heading for Willows');
  });
});

describe('the other way round', () => {
  it('has every course in reverse, as a course of its own', () => {
    const fwd = world.courses.filter((c) => !isReversed(c.id));
    expect(world.courses.length).toBe(fwd.length * 2);
    for (const c of fwd) {
      const back = courseDirection(c.id, true)!;
      expect(isReversed(back)).toBe(true);
      expect(courseDirection(back, false)).toBe(c.id);
      const [a, b] = [route(c.id), route(back)];
      expect(b.lengthM).toBe(a.lengthM);
      // The same road backwards: a point d from the start is d from the end.
      for (const d of [1000, 4000, 8000]) expect(Math.abs(elevationAt(b, d) - elevationAt(a, a.lengthM - d))).toBeLessThan(2);
    }
    expect(courseDirection('flat', true)).toBeNull();
    expect(courseDirection(freeRideId(world), true)).toBeNull();
    expect(isReversed('my-gpx-reverse')).toBe(false);
  });

  it('follows a reversed course and files it under that course, not the forward one', () => {
    const nav = WorldNav.forRoute(route('valley-river-reverse'))!;
    nav.update(3000);
    expect(nav.legList.slice(0, 2)).toMatchObject([{ road: 'willow-lane', reverse: true }, { road: 'coast-road', reverse: true }]);
    const ids = nav.sections(3000).map((s) => s.courseId);
    expect(ids).toContain('valley-river-reverse');
    expect(ids).not.toContain('valley-river');
  });

  it('turns a saved place round on the spot', () => {
    const p = { world: world.id, leg: { road: 'willow-lane', reverse: false }, alongM: 1500, at: 5 };
    const t = turnedRound(p);
    expect(t.leg).toEqual({ road: 'willow-lane', reverse: true });
    const [a, b] = [WorldNav.free(p).route().points[0]!, WorldNav.free(t).route().points[0]!];
    expect(Math.hypot(a.x! - b.x!, a.z! - b.z!)).toBeLessThan(2);
    expect(Math.abs(turnedRound(t).alongM - 1500)).toBeLessThanOrEqual(1);
    expect(villageStart().leg).toEqual({ road: 'mill-lane', reverse: false });
    expect(villageStart(true).leg).toEqual({ road: 'willow-lane', reverse: true });
  });
});
