/**
 * Rides to FIT activities and back.
 * Rides are written as cycling / virtual_activity so Strava and Garmin
 * Connect classify them as indoor virtual rides.
 */
import { FIT_EPOCH_S, type FitFile, type FitKind, type FitMessage, type FitValues, isFit, readFit, writeFit } from './fitFile.ts';
import type { Lap, RideRecord, Sample } from './ride.ts';
import { computeStats } from './stats.ts';

const SEMICIRCLES = 2 ** 31 / 180;
const toSemi = (deg: number) => Math.round(deg * SEMICIRCLES);

/** FIT's maker number for software without one of its own, and our product number under it. */
const DEVELOPMENT = 255;
const PRODUCT_ID = 1;

export interface FitEncodeOptions {
  /** App version (semver) written into the creator's device info, so a file can be traced to a build. */
  software?: string;
  /** Climbing (m), when it isn't simply what the samples climb (two rides joined). */
  ascentM?: number;
}

/** FIT software_version is major.minor with two decimals (scale 100); the full version goes in product_name. */
function fitSoftwareVersion(v?: string): number {
  const m = v ? /^v?(\d+)\.(\d+)/.exec(v) : null;
  return m ? Number(m[1]) + Math.min(99, Number(m[2])) / 100 : 0;
}

/** The totals of a lap, or of the ride when it starts from 0 m. */
function lapFields(samples: Sample[], startT: number, endT: number, fromM = samples[0]?.distanceM ?? 0) {
  const st = computeStats(samples, startT, endT);
  const distanceM = (samples.at(-1)?.distanceM ?? fromM) - fromM;
  // Over the lap's own distance: the samples count from the start of the ride.
  const avgSpeed = samples.length ? distanceM / samples.length : 0;
  return {
    startTime: startT,
    totalElapsedTime: (endT - startT) / 1000,
    totalTimerTime: samples.length,
    totalDistance: distanceM,
    totalAscent: st.ascentM,
    avgSpeed,
    maxSpeed: st.maxSpeedMs,
    enhancedAvgSpeed: avgSpeed,
    enhancedMaxSpeed: st.maxSpeedMs,
    avgPower: st.avgPowerW ?? undefined,
    maxPower: st.maxPowerW ?? undefined,
    normalizedPower: st.normalizedPowerW ?? undefined,
    avgHeartRate: st.avgHeartRate ?? undefined,
    maxHeartRate: st.maxHeartRate ?? undefined,
    avgCadence: st.avgCadence ?? undefined,
    maxCadence: st.maxCadence ?? undefined,
    totalWork: st.workKj * 1000,
    // Cycling: metabolic kcal ≈ mechanical kJ (≈24 % efficiency × 4.184).
    totalCalories: st.workKj,
  };
}

export const encodeFit = (ride: RideRecord, opts: FitEncodeOptions = {}) => writeFit(rideMessages(ride, opts));

/** A ride as the messages of its FIT file, in order. */
export function rideMessages(ride: RideRecord, opts: FitEncodeOptions = {}): FitMessage[] {
  const out: FitMessage[] = [];
  const add = <K extends FitKind>(kind: K, values: FitValues<K>) => out.push({ kind, values } as FitMessage);
  const start = ride.startedAt;
  const end = ride.endedAt;

  add('fileId', {
    type: 'activity',
    manufacturer: DEVELOPMENT,
    product: PRODUCT_ID,
    timeCreated: start,
    serialNumber: 1,
  });
  add('deviceInfo', {
    timestamp: start,
    deviceIndex: 0,
    manufacturer: DEVELOPMENT,
    product: PRODUCT_ID,
    softwareVersion: fitSoftwareVersion(opts.software),
    productName: opts.software ? `Wattska ${opts.software}`.slice(0, 60) : 'Wattska',
  });

  // Interleave timer events and records in time order.
  const events = [...ride.events].sort((a, b) => a.t - b.t);
  let ei = 0;
  const flushEvents = (upTo: number) => {
    while (ei < events.length && events[ei]!.t <= upTo) {
      const e = events[ei++]!;
      add('event', {
        timestamp: e.t,
        event: 'timer',
        eventType: e.type === 'start' ? 'start' : 'stopAll',
        eventGroup: 0,
      });
    }
  };

  for (const s of ride.samples) {
    flushEvents(s.t);
    const rec: FitValues<'record'> = {
      timestamp: s.t,
      distance: s.distanceM,
      speed: s.speedMs,
      enhancedSpeed: s.speedMs,
      altitude: s.altitudeM,
      enhancedAltitude: s.altitudeM,
      grade: +(s.grade * 100).toFixed(2),
    };
    if (s.powerW != null) rec.power = Math.round(s.powerW);
    if (s.heartRateBpm != null) rec.heartRate = Math.round(s.heartRateBpm);
    if (s.cadenceRpm != null) rec.cadence = Math.round(s.cadenceRpm);
    if (ride.geo && s.lat != null && s.lon != null) {
      rec.positionLat = toSemi(s.lat);
      rec.positionLong = toSemi(s.lon);
    }
    add('record', rec);
  }
  flushEvents(Infinity);

  const laps: Lap[] = ride.laps.length
    ? ride.laps
    : [{ startT: ride.startedAt, endT: ride.endedAt, startIdx: 0, endIdx: ride.samples.length, trigger: 'session_end' }];
  laps.forEach((lap, i) => {
    const triggers = { manual: 'manual', distance: 'distance', step: 'time', session_end: 'sessionEnd', position: 'positionLap' } as const;
    add('lap', {
      messageIndex: i,
      timestamp: lap.endT,
      event: 'lap',
      eventType: 'stop',
      lapTrigger: triggers[lap.trigger],
      sport: 'cycling',
      subSport: 'virtualActivity',
      ...lapFields(ride.samples.slice(lap.startIdx, lap.endIdx), lap.startT, lap.endT),
    });
  });

  const session = lapFields(ride.samples, ride.startedAt, ride.endedAt, 0);
  add('session', {
    messageIndex: 0,
    timestamp: end,
    event: 'session',
    eventType: 'stop',
    trigger: 'activityEnd',
    sport: 'cycling',
    subSport: 'virtualActivity',
    firstLapIndex: 0,
    numLaps: laps.length,
    ...session,
    ...(opts.ascentM != null ? { totalAscent: opts.ascentM } : {}),
  });
  add('activity', {
    timestamp: end,
    numSessions: 1,
    type: 'manual',
    event: 'activity',
    eventType: 'stop',
    totalTimerTime: session.totalTimerTime,
    localTimestamp: Math.round((end - new Date(end).getTimezoneOffset() * 60000) / 1000) - FIT_EPOCH_S,
  });
  return out;
}

export interface FitSummary {
  ok: boolean;
  errors: string[];
  startTime?: string;
  sport?: string;
  subSport?: string;
  records: number;
  laps: number;
  totalDistanceM?: number;
  totalTimerS?: number;
  totalElapsedS?: number;
  avgPowerW?: number;
  normalizedPowerW?: number;
  maxPowerW?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  avgCadence?: number;
  totalAscentM?: number;
  hasGps: boolean;
  /** Recording software, from the creator's device info (e.g. "Wattska 0.1.0+3f9c2ab"). */
  software?: string;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const orNull = (v: unknown) => num(v) ?? null;
const text = (v: unknown) => (v == null ? undefined : String(v));

/** The recording software, from the device that made the file. */
export const fitSoftware = (m: FitFile) => text(m.deviceInfo.find((d) => d.deviceIndex === 0)?.productName);

/** Decode a FIT file and summarise it. Used to validate output and index uploads. */
export function decodeFit(bytes: Uint8Array): FitSummary {
  if (!isFit(bytes)) return { ok: false, errors: ['not a FIT file'], records: 0, laps: 0, hasGps: false };
  return summarise(readFit(bytes));
}

function summarise(m: FitFile): FitSummary {
  const s = m.session[0];
  return {
    ok: m.errors.length === 0 && !!s,
    errors: s ? m.errors : [...m.errors, 'no session message'],
    startTime: num(s?.startTime) != null ? new Date(num(s!.startTime)!).toISOString() : undefined,
    sport: text(s?.sport),
    subSport: text(s?.subSport),
    records: m.record.length,
    laps: m.lap.length,
    totalDistanceM: num(s?.totalDistance),
    totalTimerS: num(s?.totalTimerTime),
    totalElapsedS: num(s?.totalElapsedTime),
    avgPowerW: num(s?.avgPower),
    normalizedPowerW: num(s?.normalizedPower),
    maxPowerW: num(s?.maxPower),
    avgHeartRate: num(s?.avgHeartRate),
    maxHeartRate: num(s?.maxHeartRate),
    avgCadence: num(s?.avgCadence),
    totalAscentM: num(s?.totalAscent),
    hasGps: m.record.some((r) => r.positionLat != null),
    software: fitSoftware(m),
  };
}

export interface FitLap {
  startS: number;
  durationS: number;
  distanceM: number | null;
  avgPowerW: number | null;
  maxPowerW: number | null;
  normalizedPowerW: number | null;
  avgHeartRate: number | null;
  avgCadence: number | null;
}

/** Column-oriented 1 Hz-ish series from a FIT file, for charts and analysis. */
export interface FitDetail {
  summary: FitSummary;
  startMs: number | null;
  /** Seconds since the first record. */
  t: number[];
  power: (number | null)[];
  heartRate: (number | null)[];
  cadence: (number | null)[];
  speedMs: (number | null)[];
  distanceM: (number | null)[];
  altitudeM: (number | null)[];
  laps: FitLap[];
}

export function decodeFitDetail(bytes: Uint8Array): FitDetail {
  const m = readFit(bytes);
  const startMs = orNull(m.record[0]?.timestamp);
  const out: FitDetail = {
    summary: summarise(m),
    startMs,
    t: [],
    power: [],
    heartRate: [],
    cadence: [],
    speedMs: [],
    distanceM: [],
    altitudeM: [],
    laps: [],
  };
  for (const r of m.record) {
    const ts = orNull(r.timestamp);
    out.t.push(ts != null && startMs != null ? (ts - startMs) / 1000 : out.t.length);
    out.power.push(orNull(r.power));
    out.heartRate.push(orNull(r.heartRate));
    out.cadence.push(orNull(r.cadence));
    out.speedMs.push(orNull(r.enhancedSpeed) ?? orNull(r.speed));
    out.distanceM.push(orNull(r.distance));
    out.altitudeM.push(orNull(r.enhancedAltitude) ?? orNull(r.altitude));
  }
  for (const l of m.lap) {
    const st = orNull(l.startTime);
    out.laps.push({
      startS: st != null && startMs != null ? (st - startMs) / 1000 : 0,
      durationS: orNull(l.totalTimerTime) ?? 0,
      distanceM: orNull(l.totalDistance),
      avgPowerW: orNull(l.avgPower),
      maxPowerW: orNull(l.maxPower),
      normalizedPowerW: orNull(l.normalizedPower),
      avgHeartRate: orNull(l.avgHeartRate),
      avgCadence: orNull(l.avgCadence),
    });
  }
  return out;
}
