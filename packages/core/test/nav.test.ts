import { describe, expect, it } from 'vitest';
import { builtInWorld, DEFAULT_PROFILE, navRoute, RideEngine, routePath, syntheticRoutes, WorldNav, type Route } from '../src/index.ts';

const world = builtInWorld();
const course = (id: string) => world.courses.find((c) => c.id === id)!;
const route = (id: string): Route => syntheticRoutes().find((r) => r.id === id)!;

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
      const nav = WorldNav.forRoute(syntheticRoutes().find((r) => r.id === id)!)!;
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
    const r = syntheticRoutes().find((x) => x.id === routeId)!;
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
