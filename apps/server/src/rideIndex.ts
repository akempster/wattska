/** The ride index: what is stored about each ride, and what is worked out from it. */
import type { FastifyBaseLogger } from 'fastify';
import {
  allWorlds,
  type CareerRide,
  type CourseSection,
  type DifficultyStep,
  CURVE_DURATIONS,
  decodeFitDetail,
  FACTS_VERSION,
  fillRouteIds,
  type FitSummary,
  fullRiding,
  normaliseProfile,
  powerCurve,
  type RideFacts,
  rideFacts,
  type RouteSummary,
  segmentEfforts,
  type SegmentEffort,
  SEGMENTS_V,
  syntheticRoutes,
  type TimedRide,
} from '@wattska/core';
import type { Store } from './store.ts';

export interface RideIndexEntry {
  id: string;
  file: string;
  sha256: string;
  uploadedAt: string;
  name?: string;
  /** Route the ride was on (sent by the client since 0.1.1; older rides matched by name). */
  routeId?: string;
  /** In a connected world: the stretches that followed each course (docs/world.md). */
  sections?: CourseSection[];
  /** How steep the hills felt along the ride, in % of real (sent since 0.2.1). */
  difficulty?: DifficultyStep[];
  /** The rider's clock at the start, in minutes ahead of UTC (sent since 0.2.1). */
  tzMin?: number;
  summary: FitSummary;
  /** Mean-maximal power by duration (s → W). */
  curve?: Record<string, number>;
  /** Which way the curve was worked out (CURVE_VERSION); older ones are worked out again. */
  curveV?: number;
  /** Max speed and fastest efforts, worked out once from the samples (see core career.ts). */
  facts?: RideFacts;
  /** Times over the timed climbs and sprints (core segments.ts), and which version of them. */
  segments?: SegmentEffort[];
  segmentsV?: number;
  /** App version that recorded the ride, and server version that stored it. */
  clientVersion?: string;
  serverVersion?: string;
  /** Done signed out while there were accounts, so perhaps not by the owner: OwnHub doesn't get it. */
  signedOut?: true;
  /** The two rides this one was joined from, as they were (routes/joining.ts). Their files are kept. */
  joined?: RideIndexEntry[];
}

/** A ride and, if it was joined, every ride it was made from. */
export const withParts = (r: RideIndexEntry): RideIndexEntry[] => [r, ...(r.joined ?? []).flatMap(withParts)];

export type PersonalBest =
  | { kind: 'power'; durationS: number; value: number; previous: number | null }
  | { kind: 'distance' | 'duration' | 'climb' | 'work'; value: number; previous: number | null };

/** Best power per duration across rides, with where it came from. */
export function bestCurve(rides: RideIndexEntry[]): Record<string, { watts: number; rideId: string; date?: string }> {
  const best: Record<string, { watts: number; rideId: string; date?: string }> = {};
  for (const r of rides) {
    for (const [d, w] of Object.entries(r.curve ?? {})) {
      if (!best[d] || w > best[d].watts) best[d] = { watts: w, rideId: r.id, date: r.summary.startTime };
    }
  }
  return best;
}

/**
 * Curves stored with an older version are worked out again. Version 2 left out
 * short high-cadence bursts between coasting, which threw away real sprints;
 * version 3 counts all the power in the file;
 * version 4 counts a rest as no power, instead of joining up the riding either side.
 */
const CURVE_VERSION = 4;

export const totals = (r: RideIndexEntry) => ({
  distance: r.summary.totalDistanceM ?? 0,
  duration: r.summary.totalTimerS ?? 0,
  climb: r.summary.totalAscentM ?? 0,
  work: Math.round(((r.summary.avgPowerW ?? 0) * (r.summary.totalTimerS ?? 0)) / 1000),
});

/** Personal bests the new ride sets against the earlier ones. */
export function newBests(prev: RideIndexEntry[], ride: RideIndexEntry): PersonalBest[] {
  const out: PersonalBest[] = [];
  const curve = bestCurve(prev);
  for (const [d, w] of Object.entries(ride.curve ?? {})) {
    const p = curve[d]?.watts ?? null;
    if (Number(d) >= 5 && (p == null || w > p)) out.push({ kind: 'power', durationS: Number(d), value: w, previous: p });
  }
  const t = totals(ride);
  for (const k of ['distance', 'duration', 'climb', 'work'] as const) {
    const p = prev.length ? Math.max(...prev.map((r) => totals(r)[k])) : null;
    if (t[k] > 0 && (p == null || t[k] > p)) out.push({ kind: k, value: t[k], previous: p });
  }
  return out;
}

type Analysed = Required<Pick<RideIndexEntry, 'curve' | 'curveV' | 'facts' | 'segments' | 'segmentsV'>>;

/** Power curve, career facts and timed segments from a ride's samples (one decode). */
export function analyse(bytes: Uint8Array, ftpW: number | null, ride: Pick<RideIndexEntry, 'routeId' | 'sections' | 'difficulty'>): Analysed {
  const d = decodeFitDetail(bytes);
  return { curve: powerCurve(d.power.map((w) => w ?? 0), CURVE_DURATIONS, d.t), curveV: CURVE_VERSION, facts: rideFacts(d, ftpW, ride.difficulty), segments: segmentEfforts(allWorlds(), ride, d), segmentsV: SEGMENTS_V };
}

/**
 * FTP for the effort bonus: the rider's own setting, else 95 % of their best
 * 20-minute power, else none (rides then earn base XP only).
 */
export function ftpFor(profileFtp: number | undefined, rides: RideIndexEntry[]): number | null {
  if (profileFtp) return profileFtp;
  const best20 = Math.max(0, ...rides.map((r) => r.curve?.['1200'] ?? 0));
  return best20 > 0 ? Math.round(best20 * 0.95) : null;
}

export const timedRide = (r: RideIndexEntry): TimedRide => ({ id: r.id, date: r.summary.startTime, efforts: r.segments ?? [] });

export function careerRide(r: RideIndexEntry): CareerRide {
  const t = totals(r);
  const full = fullRiding({ sections: r.sections, difficulty: r.difficulty, distanceM: t.distance }, r.facts?.fullAscentM ?? 0);
  return {
    id: r.id,
    date: r.summary.startTime,
    ...(r.tzMin != null ? { tzMin: r.tzMin } : {}),
    name: r.name,
    distanceM: t.distance,
    movingS: t.duration,
    ascentM: t.climb,
    workKj: t.work,
    curve: r.curve,
    facts: r.facts,
    ...(full ? { full } : {}),
  };
}

/**
 * The ride index over the store: rides.json, filled in once with what older rides didn't record (their
 * route, career facts and power curve), and which rides count (false starts left out).
 */
export function openRideIndex(store: Store, minCountedS: number, log: FastifyBaseLogger) {
  const readRides = () => store.readJson<RideIndexEntry[]>('rides.json', []);
  const profileFtp = async () => normaliseProfile((await store.readJson<unknown>('profile.json', null)) as never).ftpW;
  /** The ride index; rides stored before career facts existed get them worked out once and saved. */
  const synthetic = syntheticRoutes();
  const loadRouteIndex = () => store.readJson<RouteSummary[]>('routes.json', []);
  let backfilled = false;
  const loadRides = async () => {
    const rides = await readRides();
    if (backfilled) return rides;
    let changed = fillRouteIds(rides, [...synthetic, ...(await loadRouteIndex())]);
    const ftp = ftpFor(await profileFtp(), rides);
    for (const r of rides) {
      const factsOk = r.facts && r.facts.v >= FACTS_VERSION && (r.facts.ftpW || !ftp) && (!r.difficulty || r.facts.fullAscentM != null);
      const curveOk = r.curve && (r.curveV ?? 1) >= CURVE_VERSION;
      const segmentsOk = r.segmentsV === SEGMENTS_V;
      if (factsOk && curveOk && segmentsOk) continue;
      try {
        // Hard minutes keep to the FTP the ride was scored with, not today's.
        const a = analyse(new Uint8Array(await store.read(r.file)), r.facts?.ftpW ?? ftp, r);
        if (!factsOk) r.facts = a.facts;
        r.curve = a.curve;
        r.curveV = a.curveV;
        r.segments = a.segments;
        r.segmentsV = a.segmentsV;
        changed = true;
      } catch (e) {
        log.warn({ ride: r.id, err: (e as Error).message }, 'could not work out ride facts');
      }
    }
    if (changed) await store.writeJson('rides.json', rides);
    backfilled = true;
    return rides;
  };

  const counts = (r: RideIndexEntry) => (r.summary.totalTimerS ?? 0) >= minCountedS;
  /** Rides that count towards bests, career and totals (false starts left out). */
  const countedRides = async () => (await loadRides()).filter(counts);

  return { readRides, profileFtp, synthetic, loadRouteIndex, loadRides, counts, countedRides, minCountedS };
}

export type RideIndex = ReturnType<typeof openRideIndex>;
