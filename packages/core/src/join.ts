/**
 * Joining a ride to the one just before it, so a ride ended by mistake or cut short carries on as one
 * activity. The FIT file is rebuilt from both rides' samples: one timer stopped for the gap between,
 * the distance carrying on from the first. Both original files are kept, so it can be undone.
 */
import { Decoder, Stream } from '@garmin/fitsdk';
import { addDifficulty, type DifficultyStep } from './difficulty.ts';
import { encodeFit } from './fit.ts';
import type { CourseSection } from './nav.ts';
import type { Lap, RideRecord, Sample, TimerEvent } from './ride.ts';
import { computeStats } from './stats.ts';

/** The longest gap between two rides that can be joined. */
export const JOIN_WITHIN_MS = 15 * 60_000;

/** The gap from one ride's end to the next one's start, or null if they're too far apart (or overlap) to join. */
export function joinGapMs(endedAt: number, startedAt: number): number | null {
  const gap = startedAt - endedAt;
  // FIT times are whole seconds, so back-to-back rides can look a moment out of order.
  return gap >= -2000 && gap <= JOIN_WITHIN_MS ? Math.max(0, gap) : null;
}

/** The ride before, offered for joining. */
export interface JoinOffer {
  id: string;
  name?: string;
  startTime: string;
  timerS: number;
  distanceM: number;
  gapS: number;
}

type Part = Pick<RideRecord, 'startedAt' | 'endedAt' | 'geo' | 'samples' | 'laps' | 'events'> & { ascentM: number; software?: string };

const TRIGGERS: Record<string, Lap['trigger']> = { manual: 'manual', distance: 'distance', time: 'step', sessionEnd: 'session_end', positionLap: 'position' };
const DEG = 180 / 2 ** 31;

/** One of our own FIT files back as the samples, laps and timer events it was made from. */
function readPart(bytes: Uint8Array): Part {
  const { messages, errors } = new Decoder(Stream.fromByteArray(Array.from(bytes))).read({ convertTypesToStrings: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = messages as any;
  const session = m.sessionMesgs?.[0];
  if (errors.length || !session || !m.recordMesgs?.length) throw new Error('could not read the ride file');
  const ms = (v: unknown) => new Date(v as Date).getTime();
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  let d = 0;
  let alt = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const samples: Sample[] = m.recordMesgs.map((r: any) => ({
    t: ms(r.timestamp),
    powerW: num(r.power),
    cadenceRpm: num(r.cadence),
    heartRateBpm: num(r.heartRate),
    speedMs: num(r.enhancedSpeed) ?? num(r.speed) ?? 0,
    distanceM: (d = num(r.distance) ?? d),
    altitudeM: (alt = num(r.enhancedAltitude) ?? num(r.altitude) ?? alt),
    grade: (num(r.grade) ?? 0) / 100,
    ...(num(r.positionLat) != null && num(r.positionLong) != null ? { lat: r.positionLat * DEG, lon: r.positionLong * DEG } : {}),
  }));
  // A lap's timer counts its samples, one a second.
  let idx = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const laps: Lap[] = (m.lapMesgs ?? []).map((l: any, i: number, all: unknown[]) => {
    const startIdx = idx;
    idx = i === all.length - 1 ? samples.length : Math.min(samples.length, idx + Math.round(num(l.totalTimerTime) ?? 0));
    return { startT: ms(l.startTime), endT: ms(l.timestamp), startIdx, endIdx: idx, trigger: TRIGGERS[l.lapTrigger] ?? 'manual' };
  });
  const events: TimerEvent[] = (m.eventMesgs ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((e: any) => e.event === 'timer')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((e: any) => ({ t: ms(e.timestamp), type: e.eventType === 'start' ? 'start' : 'stop' }));
  const startedAt = ms(session.startTime);
  return {
    startedAt,
    endedAt: startedAt + (num(session.totalElapsedTime) ?? 0) * 1000,
    geo: samples.some((s) => s.lat != null),
    samples,
    laps,
    events,
    ascentM: num(session.totalAscent) ?? 0,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    software: (m.deviceInfoMesgs ?? []).find((x: any) => x.deviceIndex === 'creator' || x.deviceIndex === 0)?.productName?.replace(/^Neutron ?/, ''),
  };
}

/** One FIT file from two, the second's distance carrying on from the first's. */
export function joinFits(first: Uint8Array, second: Uint8Array): Uint8Array {
  const a = readPart(first);
  const b = readPart(second);
  const offset = a.samples.at(-1)!.distanceM;
  const n = a.samples.length;
  const samples = [...a.samples, ...b.samples.map((s) => ({ ...s, distanceM: s.distanceM + offset }))];
  const ride: RideRecord = {
    id: '',
    routeId: '',
    routeName: '',
    startedAt: a.startedAt,
    endedAt: b.endedAt,
    geo: a.geo || b.geo,
    samples,
    laps: [...a.laps, ...b.laps.map((l) => ({ ...l, startIdx: l.startIdx + n, endIdx: l.endIdx + n }))],
    events: [...a.events, ...b.events],
    stats: computeStats(samples, a.startedAt, b.endedAt),
  };
  // The second may start at a different height: that step isn't climbing.
  return encodeFit(ride, { software: b.software || undefined, ascentM: a.ascentM + b.ascentM });
}

/** What the joining needs of each ride besides its file. */
export interface JoinPart {
  distanceM: number;
  timerS: number;
  routeId?: string;
  sections?: CourseSection[];
  difficulty?: DifficultyStep[];
}

/** A ride on a route of its own (no sections) becomes a stretch of that route, so it still counts as one. */
const sectionsOf = (p: JoinPart): CourseSection[] =>
  p.sections ?? (p.routeId ? [{ courseId: p.routeId, fromM: 0, toM: Math.round(p.distanceM), courseFromM: 0, movingS: Math.round(p.timerS) }] : []);

/** The stretches of course and the difficulty along both, by distance along the joined ride. */
export function joinAlong(a: JoinPart, b: JoinPart): { sections: CourseSection[]; difficulty: DifficultyStep[] } {
  const offset = Math.round(a.distanceM);
  const sections = [
    ...sectionsOf(a).map((s) => ({ ...s, toM: Math.min(s.toM, offset) })),
    ...sectionsOf(b).map((s) => ({ ...s, fromM: s.fromM + offset, toM: s.toM + offset })),
  ];
  const difficulty: DifficultyStep[] = [];
  if (a.difficulty?.length || b.difficulty?.length) {
    const unknown = [{ fromM: 0, pct: null }];
    for (const s of a.difficulty?.length ? a.difficulty : unknown) addDifficulty(difficulty, s.fromM, s.pct);
    for (const s of b.difficulty?.length ? b.difficulty : unknown) addDifficulty(difficulty, s.fromM + offset, s.pct);
  }
  return { sections, difficulty };
}
