/**
 * FIT activity encoding/decoding using Garmin's official JS SDK.
 * Rides are written as cycling / virtual_activity so Strava and Garmin
 * Connect classify them as indoor virtual rides.
 */
import { Decoder, Encoder, Profile, Stream } from '@garmin/fitsdk';
import type { Lap, RideRecord, Sample } from './ride.ts';
import { computeStats } from './stats.ts';

const SEMICIRCLES = 2 ** 31 / 180;
const toSemi = (deg: number) => Math.round(deg * SEMICIRCLES);

/** FIT product id under manufacturer "development" (255). */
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

function lapFields(samples: Sample[], startT: number, endT: number) {
  const st = computeStats(samples, startT, endT);
  const first = samples[0];
  const last = samples[samples.length - 1];
  return {
    startTime: new Date(startT),
    totalElapsedTime: (endT - startT) / 1000,
    totalTimerTime: samples.length,
    totalDistance: first && last ? last.distanceM - first.distanceM : 0,
    totalAscent: st.ascentM,
    avgSpeed: st.avgSpeedMs,
    maxSpeed: st.maxSpeedMs,
    enhancedAvgSpeed: st.avgSpeedMs,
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

export function encodeFit(ride: RideRecord, opts: FitEncodeOptions = {}): Uint8Array {
  const encoder = new Encoder();
  // The SDK's Mesg typing is too loose for literal checks; field names follow its Profile.
  const enc = { onMesg: (num: number, m: Record<string, unknown>) => encoder.onMesg(num, m as never) };
  const start = new Date(ride.startedAt);
  const end = new Date(ride.endedAt);

  enc.onMesg(Profile.MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'development',
    product: PRODUCT_ID,
    timeCreated: start,
    serialNumber: 1,
  });
  enc.onMesg(Profile.MesgNum.DEVICE_INFO, {
    timestamp: start,
    deviceIndex: 'creator',
    manufacturer: 'development',
    product: PRODUCT_ID,
    softwareVersion: fitSoftwareVersion(opts.software),
    productName: opts.software ? `Neutron ${opts.software}`.slice(0, 60) : 'Neutron',
  });

  // Interleave timer events and records in time order.
  const events = [...ride.events].sort((a, b) => a.t - b.t);
  let ei = 0;
  const flushEvents = (upTo: number) => {
    while (ei < events.length && events[ei]!.t <= upTo) {
      const e = events[ei++]!;
      enc.onMesg(Profile.MesgNum.EVENT, {
        timestamp: new Date(e.t),
        event: 'timer',
        eventType: e.type === 'start' ? 'start' : 'stopAll',
        eventGroup: 0,
      });
    }
  };

  for (const s of ride.samples) {
    flushEvents(s.t);
    const rec: Record<string, unknown> = {
      timestamp: new Date(s.t),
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
    enc.onMesg(Profile.MesgNum.RECORD, rec);
  }
  flushEvents(Infinity);

  const laps: Lap[] = ride.laps.length
    ? ride.laps
    : [{ startT: ride.startedAt, endT: ride.endedAt, startIdx: 0, endIdx: ride.samples.length, trigger: 'session_end' }];
  laps.forEach((lap, i) => {
    const triggers = { manual: 'manual', distance: 'distance', step: 'time', session_end: 'sessionEnd', position: 'positionLap' } as const;
    enc.onMesg(Profile.MesgNum.LAP, {
      messageIndex: i,
      timestamp: new Date(lap.endT),
      event: 'lap',
      eventType: 'stop',
      lapTrigger: triggers[lap.trigger],
      sport: 'cycling',
      subSport: 'virtualActivity',
      ...lapFields(ride.samples.slice(lap.startIdx, lap.endIdx), lap.startT, lap.endT),
    });
  });

  const session = lapFields(ride.samples, ride.startedAt, ride.endedAt);
  enc.onMesg(Profile.MesgNum.SESSION, {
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
    totalDistance: ride.samples.length ? ride.samples[ride.samples.length - 1]!.distanceM : 0,
  });
  enc.onMesg(Profile.MesgNum.ACTIVITY, {
    timestamp: end,
    numSessions: 1,
    type: 'manual',
    event: 'activity',
    eventType: 'stop',
    totalTimerTime: session.totalTimerTime,
    localTimestamp: Math.round((end.getTime() - end.getTimezoneOffset() * 60000) / 1000) - 631065600,
  });
  return encoder.close();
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
  /** Recording software, from the creator's device info (e.g. "Neutron 0.1.0+3f9c2ab"). */
  software?: string;
}

/** Decode a FIT file and summarise it. Used to validate output and index uploads. */
export function decodeFit(bytes: Uint8Array): FitSummary {
  const stream = Stream.fromByteArray(Array.from(bytes));
  const errors: string[] = [];
  if (!Decoder.isFIT(stream)) return { ok: false, errors: ['not a FIT file'], records: 0, laps: 0, hasGps: false };
  const decoder = new Decoder(stream);
  if (!decoder.checkIntegrity()) errors.push('CRC/integrity check failed');
  const { messages, errors: decErrors } = decoder.read({ convertTypesToStrings: true });
  for (const e of decErrors) errors.push(String((e as Error).message ?? e));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = messages as any;
  const s = m.sessionMesgs?.[0];
  const records = m.recordMesgs ?? [];
  return {
    ok: errors.length === 0 && !!s,
    errors: s ? errors : [...errors, 'no session message'],
    startTime: s?.startTime ? new Date(s.startTime).toISOString() : undefined,
    sport: s?.sport,
    subSport: s?.subSport,
    records: records.length,
    laps: (m.lapMesgs ?? []).length,
    totalDistanceM: s?.totalDistance,
    totalTimerS: s?.totalTimerTime,
    totalElapsedS: s?.totalElapsedTime,
    avgPowerW: s?.avgPower,
    normalizedPowerW: s?.normalizedPower,
    maxPowerW: s?.maxPower,
    avgHeartRate: s?.avgHeartRate,
    maxHeartRate: s?.maxHeartRate,
    avgCadence: s?.avgCadence,
    totalAscentM: s?.totalAscent,
    hasGps: records.some((r: { positionLat?: number }) => r.positionLat != null),
    software: (m.deviceInfoMesgs ?? []).find((d: { deviceIndex?: unknown }) => d.deviceIndex === 'creator' || d.deviceIndex === 0)
      ?.productName,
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
  const summary = decodeFit(bytes);
  const stream = Stream.fromByteArray(Array.from(bytes));
  const { messages } = new Decoder(stream).read({ convertTypesToStrings: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = messages as any;
  const recs: Record<string, unknown>[] = m.recordMesgs ?? [];
  const startMs = recs[0]?.timestamp ? new Date(recs[0].timestamp as Date).getTime() : null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const out: FitDetail = {
    summary,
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
  for (const r of recs) {
    const ts = r.timestamp ? new Date(r.timestamp as Date).getTime() : null;
    out.t.push(ts != null && startMs != null ? (ts - startMs) / 1000 : out.t.length);
    out.power.push(n(r.power));
    out.heartRate.push(n(r.heartRate));
    out.cadence.push(n(r.cadence));
    out.speedMs.push(n(r.enhancedSpeed) ?? n(r.speed));
    out.distanceM.push(n(r.distance));
    out.altitudeM.push(n(r.enhancedAltitude) ?? n(r.altitude));
  }
  for (const l of m.lapMesgs ?? []) {
    const st = l.startTime ? new Date(l.startTime).getTime() : null;
    out.laps.push({
      startS: st != null && startMs != null ? (st - startMs) / 1000 : 0,
      durationS: n(l.totalTimerTime) ?? 0,
      distanceM: n(l.totalDistance),
      avgPowerW: n(l.avgPower),
      maxPowerW: n(l.maxPower),
      normalizedPowerW: n(l.normalizedPower),
      avgHeartRate: n(l.avgHeartRate),
      avgCadence: n(l.avgCadence),
    });
  }
  return out;
}
