/**
 * Timed climbs and sprints (NEU-81): marked stretches of the world's roads, how long each ride took
 * over them, and the race against your best during a ride. The server works out the times from the saved
 * rides; LiveSegments does it as you ride, with the same clock.
 */
import type { CourseSection } from './nav.ts';
import { coursesEver } from './olddata.ts';
import { legLength, roadById, type Leg, type World } from './world.ts';

export interface Segment {
  id: string;
  name: string;
  kind: 'climb' | 'sprint';
  road: string;
  /** Ridden from the road's end to its start. */
  reverse: boolean;
  /** Start and finish lines, metres along the road the way it's ridden. */
  fromM: number;
  toM: number;
}

/** Goes up when the segments move, or are timed differently: stored times are then worked out again. */
export const SEGMENTS_V = 1;

/** Times are kept at even steps of about this length (m), and at least so many, to race against. */
const SPLIT_M = 50;
const SPLITS = 20;
/** How many times a personal top ten holds. */
const TOP = 10;

/** One time over a segment. */
export interface SegmentEffort {
  id: string;
  /** Ride distance of its start line. */
  fromM: number;
  /** Seconds, to a tenth. The clock keeps running if you stop. */
  s: number;
  /** Seconds at even steps along the way, the last being `s`. */
  splits: number[];
  avgPowerW: number | null;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

export const segmentsOf = (world: World): readonly Segment[] => world.segments ?? [];

/** How far a segment climbs (m), and how steeply (fraction). */
export function segmentClimb(world: World, seg: Segment): { ascentM: number; grade: number } {
  const road = roadById(world, seg.road);
  const eleAt = (m: number) => {
    const x = ((seg.reverse ? road.lengthM - m : m) / road.lengthM) * (road.pts.length - 1);
    const i = Math.max(0, Math.min(road.pts.length - 2, Math.floor(x)));
    return road.pts[i]!.ele + (road.pts[i + 1]!.ele - road.pts[i]!.ele) * (x - i);
  };
  const up = eleAt(seg.toM) - eleAt(seg.fromM);
  return { ascentM: Math.round(up), grade: up / (seg.toM - seg.fromM) };
}

/** A stretch of a ride along one road: from `beginM` of it (the way it's ridden), for `lengthM`. */
export interface RiddenLeg extends Pick<Leg, 'road' | 'reverse'> {
  startD: number;
  beginM: number;
  lengthM: number;
}

/** A segment as a ride meets it, from line to line in ride distance. */
export interface SegmentPass {
  seg: Segment;
  fromD: number;
  toD: number;
}

/** Sections are saved in whole metres, so a line right at the end of one may be this far out (m). */
const NEAR_M = 2;

/** The segments along these legs that are ridden over both lines, in order. */
export function segmentsAlong(world: World, legs: readonly RiddenLeg[]): SegmentPass[] {
  const out: SegmentPass[] = [];
  for (const l of legs)
    for (const seg of segmentsOf(world)) {
      if (seg.road !== l.road || seg.reverse !== l.reverse) continue;
      if (l.beginM > seg.fromM + NEAR_M || l.beginM + l.lengthM < seg.toM - NEAR_M) continue;
      const fromD = l.startD + seg.fromM - l.beginM;
      out.push({ seg, fromD, toD: fromD + seg.toM - seg.fromM });
    }
  return out.sort((a, b) => a.fromD - b.fromD);
}

/** What's needed of a saved ride to know which segments it went over. */
export interface SegmentRide {
  routeId?: string;
  sections?: readonly CourseSection[];
}

/** The segments a saved ride went over, from the courses it followed. */
function segmentsRidden(world: World, ride: SegmentRide, distanceM: number): SegmentPass[] {
  const courses = [...coursesEver(world), ...world.tracks];
  const sections = ride.sections?.length ? ride.sections : ride.routeId ? [{ courseId: ride.routeId, fromM: 0, toM: distanceM, courseFromM: 0 }] : [];
  const found: SegmentPass[] = [];
  for (const s of sections) {
    const c = courses.find((x) => x.id === s.courseId);
    if (!c) continue;
    const legs: RiddenLeg[] = [];
    const lengths = c.legs.map((l) => legLength(world, l));
    let into = s.courseFromM % lengths.reduce((a, b) => a + b, 0);
    let d = s.fromM;
    const end = Math.min(s.toM, distanceM);
    for (let i = 0; d < end; i = (i + 1) % c.legs.length) {
      const len = lengths[i]!;
      if (into >= len) {
        into -= len;
        continue;
      }
      const lengthM = Math.min(len - into, end - d);
      legs.push({ road: c.legs[i]!.road, reverse: c.legs[i]!.reverse, startD: d, beginM: into, lengthM });
      d += lengthM;
      into = 0;
    }
    found.push(...segmentsAlong(world, legs));
  }
  // Courses share roads, so a stretch is often in several sections: the same pass, give or take the rounding.
  found.sort((a, b) => a.fromD - b.fromD);
  return found.filter((p, i) => !found.slice(0, i).some((q) => q.seg === p.seg && Math.abs(q.fromD - p.fromD) < 50));
}

/** A ride's samples, one a second while riding. `t`: when each was recorded (s). */
export interface RideTrack {
  t: readonly number[];
  distanceM: readonly (number | null)[];
  power: readonly (number | null)[];
}

/** Nothing recorded for longer than this (s) is a rest; a shorter gap is only an uneven clock. */
const REST_S = 3;

/** Seconds on the clock at each sample: one a sample, and the whole of a rest. */
function clockOf(t: readonly number[]): number[] {
  let c = 0;
  return t.map((x, i) => (c += i === 0 ? 0 : x - t[i - 1]! > REST_S ? x - t[i - 1]! : 1));
}

/** Distances that only ever go up, whatever is missing. */
function filled(d: readonly (number | null)[]): number[] {
  let last = 0;
  return d.map((x) => (last = x != null && Number.isFinite(x) ? Math.max(last, x) : last));
}

/** First sample at or past a distance; the number of samples if none is. */
function reached(d: readonly number[], m: number): number {
  let lo = 0;
  let hi = d.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (d[mid]! >= m) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** The clock at a distance, between the samples either side. Null if the ride didn't pass it. */
function clockAt(clock: readonly number[], d: readonly number[], m: number): number | null {
  const i = reached(d, m);
  if (i >= d.length || (i === 0 && d[0]! > m + NEAR_M)) return null;
  if (i === 0) return clock[0]!;
  return clock[i - 1]! + ((m - d[i - 1]!) / (d[i]! - d[i - 1]!)) * (clock[i]! - clock[i - 1]!);
}

function timed(p: SegmentPass, clock: readonly number[], d: readonly number[], power: readonly (number | null)[]): SegmentEffort | null {
  const start = clockAt(clock, d, p.fromD);
  if (start == null) return null;
  const splits: number[] = [];
  const n = Math.max(SPLITS, Math.round((p.toD - p.fromD) / SPLIT_M));
  for (let k = 1; k <= n; k++) {
    // The very end can be a hair past the last sample, from the rounding.
    const at = clockAt(clock, d, p.fromD + ((p.toD - p.fromD) * k) / n);
    if (at == null) return null;
    splits.push(round1(at - start));
  }
  const s = splits.at(-1)!;
  if (s <= 0) return null;
  const w = power.slice(reached(d, p.fromD), reached(d, p.toD)).filter((x): x is number => x != null);
  return { id: p.seg.id, fromM: Math.round(p.fromD), s, splits, avgPowerW: w.length ? Math.round(w.reduce((a, b) => a + b, 0) / w.length) : null };
}

/** Every segment a saved ride was timed over, in the order ridden. */
export function segmentEfforts(worlds: readonly World[], ride: SegmentRide, track: RideTrack): SegmentEffort[] {
  const d = filled(track.distanceM);
  const clock = clockOf(track.t);
  return worlds.flatMap((w) => segmentsRidden(w, ride, d.at(-1) ?? 0)).flatMap((p) => timed(p, clock, d, track.power) ?? []);
}

// ------------------------------------------------------------- top tens

export interface SegmentTime {
  rideId: string;
  date?: string;
  s: number;
  avgPowerW: number | null;
}

/** A segment with your best times over it. */
export interface SegmentBoard {
  id: string;
  name: string;
  kind: Segment['kind'];
  world: string;
  lengthM: number;
  ascentM: number;
  grade: number;
  /** How many times you've ridden it. */
  count: number;
  /** Quickest first. */
  top: SegmentTime[];
  /** The best one's splits, to race against. */
  best: number[] | null;
}

export interface TimedRide {
  id: string;
  date?: string;
  efforts: readonly SegmentEffort[];
}

export function segmentBoards(worlds: readonly World[], rides: readonly TimedRide[]): SegmentBoard[] {
  const all = new Map<string, { t: SegmentTime; splits: number[] }[]>();
  for (const r of rides)
    for (const e of r.efforts) {
      const list = all.get(e.id) ?? [];
      list.push({ t: { rideId: r.id, date: r.date, s: e.s, avgPowerW: e.avgPowerW }, splits: e.splits });
      all.set(e.id, list);
    }
  return worlds.flatMap((w) =>
    segmentsOf(w).map((seg) => {
      // The one set first keeps its place over an equal one.
      const mine = (all.get(seg.id) ?? []).sort((a, b) => a.t.s - b.t.s || (a.t.date ?? '').localeCompare(b.t.date ?? ''));
      return {
        id: seg.id,
        name: seg.name,
        kind: seg.kind,
        world: w.id,
        lengthM: seg.toM - seg.fromM,
        ...segmentClimb(w, seg),
        count: mine.length,
        top: mine.slice(0, TOP).map((x) => x.t),
        best: mine[0]?.splits ?? null,
      };
    }),
  );
}

/** How a time compares with those before it. */
export interface SegmentResult {
  id: string;
  name: string;
  kind: Segment['kind'];
  s: number;
  /** 1 = your best. Null outside the top ten. */
  rank: number | null;
  /** Your best before this; null the first time. */
  bestS: number | null;
}

function compare(b: Pick<SegmentBoard, 'id' | 'name' | 'kind'>, s: number, before: readonly number[]): SegmentResult {
  const rank = before.filter((x) => x <= s).length + 1;
  return { id: b.id, name: b.name, kind: b.kind, s, rank: rank <= TOP ? rank : null, bestS: before.length ? Math.min(...before) : null };
}

/** A ride's times against every other ride's, and its own earlier ones. */
export function segmentResults(worlds: readonly World[], efforts: readonly SegmentEffort[], others: readonly TimedRide[]): SegmentResult[] {
  const known = new Map(worlds.flatMap((w) => segmentsOf(w).map((s) => [s.id, s] as const)));
  return efforts.flatMap((e, i) => {
    const seg = known.get(e.id);
    if (!seg) return [];
    const before = [...others.flatMap((r) => r.efforts), ...efforts.slice(0, i)].filter((x) => x.id === e.id).map((x) => x.s);
    return compare(seg, e.s, before);
  });
}

// ------------------------------------------------------------- during a ride

/** Say a segment is coming from this far out (m). */
const NOTICE_M = 400;
/** And how it went for this long after it (s). */
const DONE_S = 10;

/** What the ride screen shows about a segment. */
export type LiveSegment = { id: string; name: string; kind: Segment['kind'] } & (
  | { phase: 'ahead'; inM: number; lengthM: number; grade: number; bestS: number | null }
  /** `gapS`: behind your best at this point (negative: ahead of it). Null the first time. */
  | { phase: 'on'; toGoM: number; lengthM: number; s: number; gapS: number | null; bestS: number | null }
  | ({ phase: 'done'; test?: boolean } & Pick<SegmentResult, 's' | 'rank' | 'bestS'>)
);

/** The best's time at a fraction of the way. */
function splitAt(splits: readonly number[], f: number): number {
  const x = Math.max(0, Math.min(1, f)) * splits.length;
  const i = Math.min(splits.length - 1, Math.floor(x));
  const a = i ? splits[i - 1]! : 0;
  return a + (splits[i]! - a) * (x - i);
}

/** Times segments as they're ridden, against the boards from before the ride. */
export class LiveSegments {
  private readonly boards: Map<string, { times: number[]; best: number[] | null }>;
  private readonly timedAt = new Set<string>();
  private done: { r: SegmentResult; atS: number } | null = null;

  constructor(boards: readonly SegmentBoard[]) {
    this.boards = new Map(boards.map((b) => [b.id, { times: b.top.map((t) => t.s), best: b.best }]));
  }

  /** `now`: seconds, by the samples' clock. `legs`: ridden and planned. */
  update(world: World, legs: readonly RiddenLeg[], track: RideTrack, now: number): { show: LiveSegment | null; finished: SegmentResult[] } {
    const finished: SegmentResult[] = [];
    const n = track.t.length;
    if (!n) return { show: null, finished };
    const at = filled(track.distanceM.slice(-1))[0]!;
    const passes = segmentsAlong(world, legs).filter((p) => p.fromD - at <= NOTICE_M && !this.timedAt.has(key(p)));
    let show: LiveSegment | null = null;
    let d: number[] | null = null;
    let clock: number[] = [];
    for (const p of passes) {
      const { id, name, kind } = p.seg;
      const lengthM = p.toD - p.fromD;
      const board = this.boards.get(id) ?? { times: [], best: null };
      const bestS = board.best?.at(-1) ?? null;
      if (at < p.fromD) {
        show ??= { id, name, kind, phase: 'ahead', inM: p.fromD - at, lengthM, grade: segmentClimb(world, p.seg).grade, bestS };
        continue;
      }
      if (!d) {
        d = filled(track.distanceM);
        clock = clockOf(track.t);
      }
      if (at >= p.toD) {
        this.timedAt.add(key(p));
        const e = timed(p, clock, d, track.power);
        if (!e) continue;
        const r = compare(p.seg, e.s, board.times);
        this.boards.set(id, { times: [...board.times, e.s], best: bestS == null || e.s < bestS ? e.splits : board.best });
        this.done = { r, atS: now };
        finished.push(r);
        continue;
      }
      const start = clockAt(clock, d, p.fromD);
      if (start == null) continue;
      const since = now - track.t[n - 1]!;
      const s = clock[n - 1]! - start + (since > REST_S ? since : 0);
      show = { id, name, kind, phase: 'on', toGoM: p.toD - at, lengthM, s, gapS: board.best ? s - splitAt(board.best, (at - p.fromD) / lengthM) : null, bestS };
    }
    if (this.done && now - this.done.atS >= DONE_S) this.done = null;
    if (this.done && show?.phase !== 'on') show = { ...this.done.r, phase: 'done' };
    return { show, finished };
  }
}

const key = (p: SegmentPass) => `${p.seg.id}@${Math.round(p.fromD)}`;
