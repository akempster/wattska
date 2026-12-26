/**
 * Career: totals, records, experience points, levels and achievements, all
 * derived from the stored rides. Nothing here is stored separately, so the
 * rules can change and every past ride is re-scored the same way.
 *
 * Speeds and distances are virtual (from the physics model), so they are
 * fair against your own history rather than against outdoor rides.
 */

import { fullAscent, type DifficultyStep } from './difficulty.ts';
import type { FullRiding } from './fullDifficulty.ts';
import { peakHr } from './hr.ts';
import { rolling30 } from './stats.ts';
import { homeWorld, isReversed } from './world.ts';

// ------------------------------------------------------------ per-ride facts

/** Distances (m) for "fastest N km" records. */
export const EFFORT_DISTANCES = [5000, 10000, 20000, 40000, 50000, 100000] as const;
/** Durations (s) for power records (must be in the stored power curve). */
export const POWER_RECORD_DURATIONS = [5, 60, 300, 1200, 3600] as const;

/** Current version of RideFacts; stored facts with a lower version are worked out again. */
export const FACTS_VERSION = 4;

/**
 * Shorter than this (timer seconds) and a stored ride is a false start: it stays
 * in the ride list, but not in bests, career, totals or ride counts.
 */
export const MIN_COUNTED_S = 120;

/** Seconds spent in the hard power zones (share of FTP). */
export interface HardSeconds {
  /** 76–90 % of FTP. */
  tempo: number;
  /** 91–105 %. */
  threshold: number;
  /** Above 105 %. */
  vo2: number;
}

/** Extra facts worked out once per ride from its samples. */
export interface RideFacts {
  v: number;
  maxSpeedMs: number;
  /** Distance (m, as a string key) → fastest time (s) to cover it within the ride. */
  efforts: Record<string, number>;
  /** Time in hard zones, against `ftpW` (the FTP known when the facts were worked out). */
  hard?: HardSeconds;
  ftpW?: number;
  /** Highest heart rate held for a few seconds (bpm), if heart rate was recorded (facts v3). */
  maxHrBpm?: number;
  /** Climbed with the trainer at 100% difficulty (m), for rides that saved their difficulty. */
  fullAscentM?: number;
}

/**
 * Seconds in each hard zone from 1 Hz power. Uses a 30 s rolling average so
 * a few spiky seconds don't count as an interval. `t` (s) says when each was
 * recorded, so an effort before a rest doesn't count again after it.
 */
export function hardSeconds(power: readonly (number | null)[], ftpW: number, t?: readonly number[]): HardSeconds {
  const out: HardSeconds = { tempo: 0, threshold: 0, vo2: 0 };
  if (!(ftpW > 0)) return out;
  for (const avg of rolling30(power, t)) {
    const r = avg / ftpW;
    if (r > 1.05) out.vo2++;
    else if (r > 0.9) out.threshold++;
    else if (r > 0.75) out.tempo++;
  }
  return out;
}

/**
 * Fastest time to cover each distance, from cumulative distance samples. By the clock (`t`, s), so a pause
 * on the way counts, as it does in power bests.
 * Linear within a sample step; samples with no distance are skipped.
 */
export function fastestEfforts(
  t: number[],
  d: (number | null)[],
  distances: readonly number[] = EFFORT_DISTANCES,
): Record<string, number> {
  const pts: [number, number][] = [];
  for (let i = 0; i < t.length; i++) {
    const di = d[i];
    if (di != null && Number.isFinite(di) && Number.isFinite(t[i]!)) pts.push([t[i]!, di]);
  }
  const out: Record<string, number> = {};
  for (const D of distances) {
    if (!pts.length || pts[pts.length - 1]![1] - pts[0]![1] < D) continue;
    let best = Infinity;
    let i = 0;
    for (let j = 1; j < pts.length; j++) {
      // Move the start up while the window still covers D.
      while (i + 1 < j && pts[j]![1] - pts[i + 1]![1] >= D) i++;
      const span = pts[j]![1] - pts[i]![1];
      if (span >= D) {
        // Scale back the overshoot so a coarse sample step doesn't penalise the time.
        const time = (pts[j]![0] - pts[i]![0]) * (D / span);
        if (time > 0 && time < best) best = time;
      }
    }
    if (best < Infinity) out[String(D)] = Math.round(best);
  }
  return out;
}

export function rideFacts(
  detail: { t: number[]; speedMs: (number | null)[]; distanceM: (number | null)[]; power?: (number | null)[]; heartRate?: (number | null)[]; altitudeM?: (number | null)[] },
  ftpW?: number | null,
  difficulty?: readonly DifficultyStep[],
): RideFacts {
  let maxSpeedMs = 0;
  for (const v of detail.speedMs) if (v != null && v > maxSpeedMs && v < 40) maxSpeedMs = v;
  const hr = detail.heartRate ? peakHr(detail.heartRate) : null;
  return {
    v: FACTS_VERSION,
    maxSpeedMs: +maxSpeedMs.toFixed(2),
    efforts: fastestEfforts(detail.t, detail.distanceM),
    ...(ftpW && detail.power ? { hard: hardSeconds(detail.power, ftpW, detail.t), ftpW } : {}),
    ...(hr != null ? { maxHrBpm: hr } : {}),
    ...(difficulty?.length && detail.altitudeM ? { fullAscentM: fullAscent(detail.distanceM, detail.altitudeM, difficulty) } : {}),
  };
}

// ------------------------------------------------------------ input

/** What the career needs from each stored ride. */
export interface CareerRide {
  id: string;
  /** ISO start time. Rides without one are counted but not dated. */
  date?: string;
  /** The rider's clock then, in minutes ahead of UTC: years and months go by their date. Left out, UTC. */
  tzMin?: number;
  name?: string;
  distanceM: number;
  movingS: number;
  ascentM: number;
  workKj: number;
  /** Mean-maximal power by duration (s → W). */
  curve?: Record<string, number>;
  facts?: RideFacts;
  /** What it did at 100% trainer difficulty (fullDifficulty.ts). Left out for rides that didn't save theirs. */
  full?: FullRiding;
}

// ------------------------------------------------------------ XP and levels

/**
 * Base XP: every ride earns it, long and easy ones included.
 * 2 per minute, 5 per km, 1 per 10 m climbed.
 */
export function baseXp(r: CareerRide): number {
  return Math.round((r.movingS / 60) * 2 + (r.distanceM / 1000) * 5 + r.ascentM / 10);
}

/** Extra XP per minute in each hard zone, on top of the base. */
export const EFFORT_XP_PER_MIN: Readonly<HardSeconds> = { tempo: 1, threshold: 3, vo2: 5 };

/** Effort bonus: hard minutes earn extra, so intervals and races pay off. */
export function effortXp(r: CareerRide): number {
  const h = r.facts?.hard;
  if (!h) return 0;
  return Math.round(
    (h.tempo / 60) * EFFORT_XP_PER_MIN.tempo +
      (h.threshold / 60) * EFFORT_XP_PER_MIN.threshold +
      (h.vo2 / 60) * EFFORT_XP_PER_MIN.vo2,
  );
}

export function rideXp(r: CareerRide): number {
  return baseXp(r) + effortXp(r);
}

/** Total XP needed to reach a level (level 1 = 0). Grows a bit faster than linearly, with no top level. */
export function xpForLevel(n: number): number {
  return n <= 1 ? 0 : Math.round(500 * Math.pow(n - 1, 1.5));
}

export function levelFor(xp: number): { n: number; xp: number; floor: number; next: number; progress: number } {
  // Invert xpForLevel, then correct for rounding.
  let n = Math.max(1, Math.floor(Math.pow(Math.max(0, xp) / 500, 2 / 3)) + 1);
  while (n > 1 && xp < xpForLevel(n)) n--;
  while (xp >= xpForLevel(n + 1)) n++;
  const floor = xpForLevel(n);
  const next = xpForLevel(n + 1);
  return { n, xp, floor, next, progress: (xp - floor) / (next - floor) };
}

// ------------------------------------------------------------ achievements

export type Tier = 'bronze' | 'silver' | 'gold';
export const TIER_XP: Record<Tier, number> = { bronze: 50, silver: 150, gold: 400 };
/** XP for earning one again: a fifth, so repeats don't swamp the XP from riding. */
export const REPEAT_XP: Record<Tier, number> = { bronze: 10, silver: 30, gold: 80 };

/** Running state while replaying rides in date order. */
interface Tally {
  rides: number;
  distanceM: number;
  ascentM: number;
  movingS: number;
  /** Consecutive calendar weeks (UTC, Monday start) with a ride, ending at this ride's week. */
  weekStreak: number;
  /** Rides in this ride's week. */
  ridesThisWeek: number;
  /** The rider's calendar month and year at this ride ('2026-12'), and what's been done in them. */
  month: string | null;
  year: string | null;
  ridesThisYear: number;
  /** Months of this year with a ride. */
  monthsRidden: number;
  monthDistanceM: number;
  monthAscentM: number;
  yearDistanceM: number;
  /** Most distance in any earlier year. */
  bestYearM: number;
  /** At 100% trainer difficulty: climbed, and the home world's courses gone round. */
  fullAscentM: number;
  fullCourses: Set<string>;
}

/** Move the tally into the month and year of t, starting their counts afresh if they're new. */
function rollTo(t: Tally, ms: number, tzMin: number): void {
  const month = new Date(ms + tzMin * 60_000).toISOString().slice(0, 7);
  const year = month.slice(0, 4);
  if (year !== t.year) {
    t.bestYearM = Math.max(t.bestYearM, t.yearDistanceM);
    Object.assign(t, { year, ridesThisYear: 0, monthsRidden: 0, yearDistanceM: 0 });
  }
  if (month !== t.month) Object.assign(t, { month, monthDistanceM: 0, monthAscentM: 0 });
}

interface AchievementRule {
  id: string;
  name: string;
  description: string;
  tier: Tier;
  /** Earned by finishing the ride, so not shown during it. */
  atEnd?: boolean;
  /** Cumulative goals show progress; one-ride goals just unlock. */
  progress?: (t: Tally) => { value: number; target: number } | null;
  test: (t: Tally, r: CareerRide) => boolean;
  /** Can be earned again: once for each different answer (the ride, its month, its year). Null: not this time. */
  again?: (t: Tally, r: CareerRide) => string | null;
}

const km = (n: number) => n * 1000;

function cumulative(
  id: string,
  name: string,
  description: string,
  tier: Tier,
  value: (t: Tally) => number,
  target: number,
): AchievementRule {
  return { id, name, description, tier, progress: (t) => ({ value: value(t), target }), test: (t) => value(t) >= target };
}

function single(id: string, name: string, description: string, tier: Tier, test: (r: CareerRide) => boolean): AchievementRule {
  return { id, name, description, tier, test: (_t, r) => test(r) };
}

const eachRide = (a: AchievementRule): AchievementRule => ({ ...a, again: (_t, r) => r.id });
const eachMonth = (a: AchievementRule): AchievementRule => ({ ...a, again: (t) => t.month });
const eachYear = (a: AchievementRule): AchievementRule => ({ ...a, again: (t) => t.year });

/** 100 miles. */
const MILES_100_M = 160_934;

/** Its courses, one for both directions. */
const homeCourses = () => homeWorld().courses.filter((c) => !isReversed(c.id));

const effort = (r: CareerRide, d: number) => r.facts?.efforts[String(d)];
const power = (r: CareerRide, s: number) => r.curve?.[String(s)] ?? 0;

export const ACHIEVEMENTS: AchievementRule[] = [
  // Showing up
  { ...cumulative('rides-1', 'Clipped in', 'Finish your first ride', 'bronze', (t) => t.rides, 1), atEnd: true },
  { ...cumulative('rides-10', 'Regular', 'Finish 10 rides', 'bronze', (t) => t.rides, 10), atEnd: true },
  { ...cumulative('rides-50', 'Habit', 'Finish 50 rides', 'silver', (t) => t.rides, 50), atEnd: true },
  { ...cumulative('rides-100', 'Centurion', 'Finish 100 rides', 'gold', (t) => t.rides, 100), atEnd: true },
  { ...cumulative('rides-250', 'Lifer', 'Finish 250 rides', 'gold', (t) => t.rides, 250), atEnd: true },
  // Consistency
  cumulative('streak-4', 'Four weeks running', 'Ride every week for 4 weeks in a row', 'bronze', (t) => t.weekStreak, 4),
  cumulative('streak-12', 'Season builder', 'Ride every week for 12 weeks in a row', 'silver', (t) => t.weekStreak, 12),
  cumulative('streak-52', 'All year', 'Ride every week for 52 weeks in a row', 'gold', (t) => t.weekStreak, 52),
  cumulative('week-5', 'Big week', 'Ride 5 times in one week', 'silver', (t) => t.ridesThisWeek, 5),
  // Distance, all time
  cumulative('dist-100', 'First hundred', 'Ride 100 km in total', 'bronze', (t) => t.distanceM, km(100)),
  cumulative('dist-1000', 'Thousand club', 'Ride 1,000 km in total', 'silver', (t) => t.distanceM, km(1000)),
  cumulative('dist-5000', 'Long haul', 'Ride 5,000 km in total', 'gold', (t) => t.distanceM, km(5000)),
  cumulative('dist-40075', 'Round the world', 'Ride 40,075 km in total', 'gold', (t) => t.distanceM, km(40075)),
  // Climbing, all time
  cumulative('climb-1000', 'Up and up', 'Climb 1,000 m in total', 'bronze', (t) => t.ascentM, 1000),
  cumulative('climb-8849', 'Everest', 'Climb 8,849 m in total', 'silver', (t) => t.ascentM, 8849),
  cumulative('climb-50000', 'Mountain goat', 'Climb 50,000 m in total', 'gold', (t) => t.ascentM, 50000),
  // Time, all time
  cumulative('time-24h', 'Day in the saddle', 'Ride 24 hours in total', 'bronze', (t) => t.movingS / 3600, 24),
  cumulative('time-100h', 'Hundred hours', 'Ride 100 hours in total', 'silver', (t) => t.movingS / 3600, 100),
  // One ride
  single('ride-40', 'Forty', 'Ride 40 km in one go', 'bronze', (r) => r.distanceM >= km(40)),
  eachRide(single('ride-100', 'Metric century', 'Ride 100 km in one go', 'gold', (r) => r.distanceM >= km(100))),
  eachRide(single('ride-100mi', 'Century', 'Ride 100 miles in one go', 'gold', (r) => r.distanceM >= MILES_100_M)),
  single('ride-2h', 'Long one', 'Ride for 2 hours in one go', 'silver', (r) => r.movingS >= 7200),
  eachRide(single('ride-climb-1000', 'Vertical kilometre', 'Climb 1,000 m in one ride', 'silver', (r) => r.ascentM >= 1000)),
  single('ride-1000kj', 'Furnace', 'Do 1,000 kJ of work in one ride', 'silver', (r) => r.workKj >= 1000),
  // Each month and year (the rider's calendar)
  eachYear(cumulative('year-first', 'Season opener', 'Take your first ride of the year', 'bronze', (t) => t.ridesThisYear, 1)),
  eachMonth(cumulative('month-300', 'Big month', 'Ride 300 km in a calendar month', 'silver', (t) => t.monthDistanceM, km(300))),
  eachMonth(cumulative('month-climb-3000', 'Mountain month', 'Climb 3,000 m in a calendar month', 'silver', (t) => t.monthAscentM, 3000)),
  eachYear(cumulative('year-months', 'Full calendar', 'Ride in every month of a year', 'gold', (t) => t.monthsRidden, 12)),
  eachYear({
    id: 'year-best',
    name: 'Biggest year yet',
    description: 'Ride further in a year than in any before it',
    tier: 'silver',
    progress: (t) => (t.bestYearM > 0 ? { value: t.yearDistanceM, target: t.bestYearM } : null),
    test: (t) => t.bestYearM > 0 && t.yearDistanceM > t.bestYearM,
  }),
  // Hills at their real steepness (trainer difficulty 100%)
  single('full-pass', 'Over the top', 'Climb the whole way to the pass at 100% difficulty', 'silver', (r) => !!r.full?.summits.includes('pass')),
  single('full-course', 'True gradient', 'Go all the way round a course at 100% difficulty', 'silver', (r) => !!r.full?.courses.length),
  {
    id: 'full-courses',
    name: 'As steep as it gets',
    description: 'Go round every course in Neutron Valley at 100% difficulty, either way round',
    tier: 'gold',
    progress: (t) => ({ value: t.fullCourses.size, target: homeCourses().length }),
    test: (t) => t.fullCourses.size >= homeCourses().length,
  },
  cumulative('full-climb-1000', 'Honest metres', 'Climb 1,000 m in total at 100% difficulty', 'silver', (t) => t.fullAscentM, 1000),
  // Speed (virtual)
  single('tt40-75', 'Time trialist', 'Cover 40 km in under 1 h 15', 'silver', (r) => (effort(r, 40000) ?? Infinity) < 4500),
  single('tt40-60', 'The hour', 'Cover 40 km in under 1 hour', 'gold', (r) => (effort(r, 40000) ?? Infinity) < 3600),
  single('speed-60', 'Sixty', 'Reach 60 km/h', 'bronze', (r) => (r.facts?.maxSpeedMs ?? 0) * 3.6 >= 60),
  // Hard efforts (against your FTP)
  single('hard-20', 'Threshold', 'Ride 20 minutes at threshold or harder in one ride', 'silver', (r) => (r.facts?.hard?.threshold ?? 0) + (r.facts?.hard?.vo2 ?? 0) >= 1200),
  single('vo2-10', 'Red line', 'Ride 10 minutes above threshold in one ride', 'gold', (r) => (r.facts?.hard?.vo2 ?? 0) >= 600),
  // Power
  single('sprint-800', 'Sprinter', 'Hold 800 W for 5 seconds', 'silver', (r) => power(r, 5) >= 800),
  single('sprint-1000', 'Kilowatt', 'Hold 1,000 W for 5 seconds', 'gold', (r) => power(r, 5) >= 1000),
];

export interface AchievementStatus {
  id: string;
  name: string;
  description: string;
  tier: Tier;
  /** For earning it the first time; just gained, when it's in a CareerDelta. */
  xp: number;
  /** The first time it was earned. */
  unlocked: { date?: string; rideId: string } | null;
  /** Every time, oldest first, for one that can be earned again. */
  times?: { date?: string; rideId: string }[];
  progress?: { value: number; target: number };
}

// ------------------------------------------------------------ records

export interface RecordEntry {
  id: string;
  label: string;
  /** 'time' = lower is better (seconds); everything else higher is better. */
  kind: 'time' | 'speed' | 'distance' | 'duration' | 'climb' | 'work' | 'power';
  value: number;
  rideId: string;
  date?: string;
}

function recordsOf(rides: CareerRide[]): RecordEntry[] {
  const out: RecordEntry[] = [];
  const top = (id: string, label: string, kind: RecordEntry['kind'], get: (r: CareerRide) => number | undefined, lower = false) => {
    let best: RecordEntry | null = null;
    for (const r of rides) {
      const v = get(r);
      if (v == null || !Number.isFinite(v) || v <= 0) continue;
      if (!best || (lower ? v < best.value : v > best.value)) best = { id, label, kind, value: v, rideId: r.id, date: r.date };
    }
    if (best) out.push(best);
  };
  for (const d of EFFORT_DISTANCES) top(`effort-${d}`, `Fastest ${d / 1000} km`, 'time', (r) => effort(r, d), true);
  top('max-speed', 'Top speed', 'speed', (r) => r.facts?.maxSpeedMs);
  top('longest', 'Longest ride', 'distance', (r) => r.distanceM);
  top('longest-time', 'Longest time', 'duration', (r) => r.movingS);
  top('most-climb', 'Most climbing', 'climb', (r) => r.ascentM);
  top('most-work', 'Most work', 'work', (r) => r.workKj);
  for (const s of POWER_RECORD_DURATIONS) {
    const label = s < 60 ? `${s} s power` : `${s / 60} min power`;
    top(`power-${s}`, label, 'power', (r) => r.curve?.[String(s)]);
  }
  return out;
}

// ------------------------------------------------------------ the career

export interface Totals {
  rides: number;
  distanceM: number;
  movingS: number;
  ascentM: number;
  workKj: number;
}

export interface Career {
  level: ReturnType<typeof levelFor>;
  /** XP from riding (base + effort) and from achievements, separately. */
  xpFromRides: number;
  xpFromEffort: number;
  xpFromAchievements: number;
  totals: Totals;
  /** Last 365 days. */
  year: Totals;
  weekStreak: number;
  records: { allTime: RecordEntry[]; year: RecordEntry[] };
  achievements: AchievementStatus[];
}

const WEEK_MS = 7 * 86400_000;
/** Index of the UTC Monday-start week containing t. */
const weekIndex = (t: number) => Math.floor((t + 3 * 86400_000) / WEEK_MS);

function totalsOf(rides: CareerRide[]): Totals {
  return rides.reduce(
    (a, r) => ({
      rides: a.rides + 1,
      distanceM: a.distanceM + r.distanceM,
      movingS: a.movingS + r.movingS,
      ascentM: a.ascentM + r.ascentM,
      workKj: a.workKj + r.workKj,
    }),
    { rides: 0, distanceM: 0, movingS: 0, ascentM: 0, workKj: 0 },
  );
}

const dateMs = (r: CareerRide) => (r.date ? Date.parse(r.date) : NaN);

export function computeCareer(input: CareerRide[], now = Date.now()): Career {
  // Oldest first; undated rides go first so they still count.
  const rides = [...input].sort((a, b) => (dateMs(a) || 0) - (dateMs(b) || 0));
  const earned = new Map<string, { key: string | null; date?: string; rideId: string }[]>();
  const tally: Tally = { rides: 0, distanceM: 0, ascentM: 0, movingS: 0, weekStreak: 0, ridesThisWeek: 0, month: null, year: null, ridesThisYear: 0, monthsRidden: 0, monthDistanceM: 0, monthAscentM: 0, yearDistanceM: 0, bestYearM: 0, fullAscentM: 0, fullCourses: new Set() };
  const home = new Set(homeCourses().map((c) => c.id));
  let lastWeek: number | null = null;
  let xpFromRides = 0;
  let xpFromEffort = 0;

  for (const r of rides) {
    tally.rides++;
    tally.distanceM += r.distanceM;
    tally.ascentM += r.ascentM;
    tally.movingS += r.movingS;
    tally.fullAscentM += r.full?.ascentM ?? 0;
    for (const c of r.full?.courses ?? []) if (home.has(c)) tally.fullCourses.add(c);
    const t = dateMs(r);
    if (Number.isFinite(t)) {
      const w = weekIndex(t);
      if (lastWeek === w) tally.ridesThisWeek++;
      else {
        tally.ridesThisWeek = 1;
        tally.weekStreak = lastWeek != null && w === lastWeek + 1 ? tally.weekStreak + 1 : 1;
        lastWeek = w;
      }
      const month = tally.month;
      rollTo(tally, t, r.tzMin ?? 0);
      if (tally.month !== month) tally.monthsRidden++;
      tally.ridesThisYear++;
      tally.monthDistanceM += r.distanceM;
      tally.monthAscentM += r.ascentM;
      tally.yearDistanceM += r.distanceM;
    }
    xpFromRides += rideXp(r);
    xpFromEffort += effortXp(r);
    for (const a of ACHIEVEMENTS) {
      const had = earned.get(a.id);
      if ((had && !a.again) || !a.test(tally, r)) continue;
      const key = a.again?.(tally, r) ?? null;
      // Rides are in date order, so a month or year already counted is the last one.
      if (a.again && (key == null || had?.at(-1)!.key === key)) continue;
      const e = { key, date: r.date, rideId: r.id };
      if (had) had.push(e);
      else earned.set(a.id, [e]);
    }
  }

  // Progress towards this month's and this year's is as of today, not the last ride.
  if (tally.month) rollTo(tally, Math.max(now, dateMs(rides.at(-1)!)), rides.at(-1)!.tzMin ?? 0);

  // The streak only counts if it reaches this week or last week.
  const nowWeek = weekIndex(now);
  const weekStreak = lastWeek != null && nowWeek - lastWeek <= 1 ? tally.weekStreak : 0;

  const achievements: AchievementStatus[] = ACHIEVEMENTS.map((a) => {
    const times = (earned.get(a.id) ?? []).map(({ date, rideId }) => ({ date, rideId }));
    const progress = a.progress?.(tally);
    return {
      id: a.id,
      name: a.name,
      description: a.description,
      tier: a.tier,
      xp: TIER_XP[a.tier],
      unlocked: times[0] ?? null,
      ...(a.again ? { times } : {}),
      ...(progress ? { progress } : {}),
    };
  });
  const xpFromAchievements = achievements.reduce((s, a) => s + (a.unlocked ? a.xp + ((a.times?.length ?? 1) - 1) * REPEAT_XP[a.tier] : 0), 0);
  const yearRides = rides.filter((r) => now - dateMs(r) <= 365 * 86400_000);

  return {
    level: levelFor(xpFromRides + xpFromAchievements),
    xpFromRides,
    xpFromEffort,
    xpFromAchievements,
    totals: totalsOf(rides),
    year: totalsOf(yearRides),
    weekStreak,
    records: { allTime: recordsOf(rides), year: recordsOf(yearRides) },
    achievements,
  };
}

/** What one new ride changed: shown on the end-of-ride screen. */
export interface CareerDelta {
  xpGained: number;
  /** Parts of xpGained: riding, hard-effort bonus, achievements. */
  xp: { base: number; effort: number; achievements: number };
  levelBefore: number;
  level: Career['level'];
  newAchievements: AchievementStatus[];
  /** All-time records this ride set (with the previous value, if any). */
  newRecords: (RecordEntry & { previous: number | null })[];
  /** Past-year records this ride set that are not also all-time records. */
  newYearRecords: (RecordEntry & { previous: number | null })[];
}

/** How many times it has been earned. */
export const timesEarned = (a: AchievementStatus): number => a.times?.length ?? (a.unlocked ? 1 : 0);

/** Achievements earned between two careers, for the first time or again, each with the XP it just gave. */
export function newlyEarned(had: ReadonlyMap<string, number>, after: Career): AchievementStatus[] {
  return after.achievements
    .filter((a) => timesEarned(a) > (had.get(a.id) ?? 0))
    .map((a) => ((had.get(a.id) ?? 0) > 0 ? { ...a, xp: REPEAT_XP[a.tier] } : a));
}

export function careerDelta(before: Career, after: Career, rideId: string): CareerDelta {
  const changed = (prev: RecordEntry[], next: RecordEntry[]) =>
    next
      .filter((r) => r.rideId === rideId)
      .map((r) => ({ ...r, previous: prev.find((p) => p.id === r.id)?.value ?? null }));
  const newRecords = changed(before.records.allTime, after.records.allTime);
  const newAchievements = newlyEarned(new Map(before.achievements.map((a) => [a.id, timesEarned(a)])), after);
  const effort = after.xpFromEffort - before.xpFromEffort;
  const achievements = after.xpFromAchievements - before.xpFromAchievements;
  const xpGained = after.level.xp - before.level.xp;
  return {
    xpGained,
    xp: { base: xpGained - effort - achievements, effort, achievements },
    levelBefore: before.level.n,
    level: after.level,
    newAchievements,
    newRecords,
    newYearRecords: changed(before.records.year, after.records.year).filter((r) => !newRecords.some((n) => n.id === r.id)),
  };
}
