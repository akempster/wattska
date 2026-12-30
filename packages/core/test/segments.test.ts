import { describe, expect, it } from 'vitest';
import {
  addWorld, decodeFitDetail, DEFAULT_PROFILE, encodeFit, encodeSections, homeWorld, LiveSegments, parseSections, RideEngine, roadById, segmentBoards, segmentClimb,
  segmentEfforts, segmentResults, segmentsOf, syntheticRoutes, WorldNav, type LiveSegment, type Segment, type SegmentBoard, type SegmentResult,
} from '../src/index.ts';
import { tinyWorld } from './tinyWorld.ts';

const world = homeWorld();
const seg = (id: string) => segmentsOf(world).find((s) => s.id === id)!;

describe('where they are', () => {
  it('climbs go up, sprints are flat, and all keep clear of the junctions', () => {
    expect(new Set(segmentsOf(world).map((s) => s.id)).size).toBe(segmentsOf(world).length);
    for (const s of segmentsOf(world)) {
      const { lengthM } = roadById(world, s.road);
      expect(s.fromM, s.id).toBeGreaterThanOrEqual(100);
      expect(lengthM - s.toM, s.id).toBeGreaterThanOrEqual(100);
      const { ascentM, grade } = segmentClimb(world, s);
      if (s.kind === 'climb') expect(grade, s.id).toBeGreaterThan(0.025);
      else expect(Math.abs(ascentM), s.id).toBeLessThanOrEqual(2);
    }
  });

  it('every course has some, and their lines are marked on the ride road', () => {
    for (const c of world.courses) {
      const nav = new WorldNav(world, c);
      nav.update(12_000);
      const lines = nav.route().segmentLines!;
      expect(lines.length, c.id).toBeGreaterThan(0);
      expect(lines.map((l) => l.d)).toEqual(lines.map((l) => l.d).sort((a, b) => a - b));
    }
  });
});

/** Ride a course at a steady power up to `m`, the way the app does, and save it. `at`: called about once a second. */
function rideCourse(id: string, m: number, watts: (d: number) => number, opts: { stopAt?: number; stopS?: number; at?: (eng: RideEngine, now: number) => void } = {}) {
  const route = syntheticRoutes().find((r) => r.id === id)!;
  const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
  let now = Date.UTC(2026, 11, 30, 9);
  eng.start(now);
  let stopped = false;
  for (let i = 0; eng.distanceM < m; i++) {
    now += 250;
    eng.pushTelemetry({ powerW: watts(eng.distanceM), cadenceRpm: 90 }, now);
    eng.tick(now);
    if (opts.stopAt && !stopped && eng.distanceM > opts.stopAt) {
      stopped = true;
      eng.pause(now);
      now += opts.stopS! * 1000;
      eng.resume(now);
    }
    if (i % 4 === 3) opts.at?.(eng, now);
  }
  const rec = eng.finish(now);
  const d = decodeFitDetail(encodeFit(rec));
  const sections = parseSections(encodeSections(rec.sections ?? []));
  return { rec, d, sections, routeId: id, efforts: segmentEfforts([world], { routeId: id, sections }, d) };
}

const live = (boards: SegmentBoard[]) => {
  const l = new LiveSegments(boards);
  const seen: LiveSegment[] = [];
  const done: SegmentResult[] = [];
  const at = (eng: RideEngine, now: number) => {
    const s = eng.samplesSince(0);
    const r = l.update(eng.nav!.world, eng.nav!.legList, { t: s.map((x) => Math.floor(x.t / 1000)), distanceM: s.map((x) => x.distanceM), power: s.map((x) => x.powerW) }, Math.floor(now / 1000));
    if (r.show) seen.push(r.show);
    done.push(...r.finished);
  };
  return { at, seen, done };
};

describe('timing', () => {
  // The beeches: up the old drove from the gate.
  const COURSE = 'valley-beeches-2';
  const END = 3300;
  const slow = rideCourse(COURSE, END, () => 200);
  const board = (rides = [slow]) => segmentBoards([world], rides.map((r, i) => ({ id: `r${i}`, date: `2026-12-0${i + 1}`, efforts: r.efforts })));

  it('times a saved ride from line to line', () => {
    expect(slow.efforts.map((e) => e.id)).toEqual(['climb-old-drove']);
    const [e] = slow.efforts;
    const s = seg('climb-old-drove');
    const between = slow.rec.samples.filter((x) => x.distanceM >= s.fromM && x.distanceM < s.toM);
    expect(Math.abs(e!.s - between.length)).toBeLessThan(1.5);
    expect(e!.avgPowerW).toBe(200);
    expect(e!.splits).toHaveLength(Math.round((s.toM - s.fromM) / 50));
    expect(e!.splits).toEqual([...e!.splits].sort((a, b) => a - b));
  });

  it('counts the time stopped on it', () => {
    const e = rideCourse(COURSE, END, () => 200, { stopAt: 1000, stopS: 60 }).efforts[0]!;
    expect(e.s - slow.efforts[0]!.s).toBeGreaterThan(55);
    expect(e.s - slow.efforts[0]!.s).toBeLessThan(80);
  });

  it("isn't timed unless both lines are crossed", () => {
    expect(rideCourse(COURSE, 2900, () => 200).efforts).toEqual([]);
    const from = { road: 'old-drove', reverse: false };
    const nav = WorldNav.free({ v: 2, world: world.id, leg: from, alongM: 400, at: 1 });
    nav.update(3500);
    expect(nav.route().segmentLines!.some((l) => l.name === seg('climb-old-drove').name)).toBe(false);
  });

  it('races your best as you ride: ahead when stronger, and the same time as is saved', () => {
    const l = live(board());
    const quick = rideCourse(COURSE, END, () => 240, { at: l.at });
    expect(l.seen[0]).toMatchObject({ id: 'climb-old-drove', phase: 'ahead', bestS: slow.efforts[0]!.s });
    const on = l.seen.flatMap((x) => (x.phase === 'on' ? [x] : []));
    expect(on.length).toBeGreaterThan(100);
    // Mostly gaining all the way, to the difference between the two at the end.
    expect(on[Math.floor(on.length / 2)]!.gapS!).toBeLessThan(-5);
    expect(Math.abs(on.at(-1)!.gapS! - (quick.efforts[0]!.s - slow.efforts[0]!.s))).toBeLessThan(2);
    expect(l.done).toHaveLength(1);
    expect(l.done[0]).toMatchObject({ rank: 1, bestS: slow.efforts[0]!.s });
    expect(Math.abs(l.done[0]!.s - quick.efforts[0]!.s)).toBeLessThan(0.3);
    expect(l.seen.at(-1)).toMatchObject({ phase: 'done', rank: 1 });
  });

  it('is level with your best when ridden the same, and has no gap the first time', () => {
    const l = live(board());
    rideCourse(COURSE, END, () => 200, { at: l.at });
    for (const x of l.seen) if (x.phase === 'on') expect(Math.abs(x.gapS!)).toBeLessThan(0.8);
    const first = live([]);
    rideCourse(COURSE, END, () => 200, { at: first.at });
    expect(first.seen.some((x) => x.phase === 'on')).toBe(true);
    for (const x of first.seen) if (x.phase === 'on') expect(x.gapS).toBeNull();
    expect(first.done[0]).toMatchObject({ rank: 1, bestS: null });
  });

  it('keeps your ten best, quickest first', () => {
    const e = slow.efforts[0]!;
    const rides = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, date: `2026-11-${10 + i}`, efforts: [{ ...e, s: 500 - ((i * 5) % 12) }] }));
    const b = segmentBoards([world], rides).find((x) => x.id === e.id)!;
    expect(b.count).toBe(12);
    expect(b.top.map((t) => t.s)).toEqual([489, 490, 491, 492, 493, 494, 495, 496, 497, 498]);
    expect(segmentResults([world], [{ ...e, s: 490.5 }, { ...e, s: 499.5 }, { ...e, s: 480 }], rides).map((r) => [r.rank, r.bestS])).toEqual([[3, 489], [null, 489], [1, 489]]);
  });
});

it('times every lap in a ride, once each though courses share the road, and races the one before', () => {
  const tiny = tinyWorld();
  const s: Segment = { id: 'tiny-sprint', name: 'North sprint', kind: 'sprint', road: 'tiny-north', reverse: false, fromM: 300, toM: 800 };
  const remove = addWorld({ ...tiny, segments: [s] });
  try {
    const route = syntheticRoutes().find((r) => r.id === 'tiny-loop')!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    const l = live([]);
    let now = Date.UTC(2026, 11, 30, 9);
    eng.start(now);
    for (let i = 0; eng.distanceM < route.lengthM + 1200; i++) {
      now += 250;
      eng.pushTelemetry({ powerW: 250 }, now);
      eng.tick(now);
      if (i % 4 === 3) l.at(eng, now);
    }
    const rec = eng.finish(now);
    const sections = parseSections(encodeSections(rec.sections!));
    expect(sections.length).toBeGreaterThan(1); // both courses go along it
    const e = segmentEfforts([{ ...tiny, segments: [s] }], { sections }, decodeFitDetail(encodeFit(rec)));
    expect(e.map((x) => x.fromM)).toEqual([300, Math.round(route.lengthM) + 300]);
    expect(l.done.map((r) => r.bestS)).toEqual([null, l.done[0]!.s]);
  } finally {
    remove();
  }
});
