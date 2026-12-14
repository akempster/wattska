import type { Sample } from './ride.ts';

export interface RideStats {
  elapsedS: number;
  movingS: number;
  distanceM: number;
  ascentM: number;
  avgPowerW: number | null;
  maxPowerW: number | null;
  normalizedPowerW: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  avgCadence: number | null;
  maxCadence: number | null;
  avgSpeedMs: number;
  maxSpeedMs: number;
  workKj: number;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
const round = (x: number | null) => (x == null ? null : Math.round(x));

/** Normalized Power: 30 s rolling mean, raised to the 4th power, averaged, 4th root. */
export function normalizedPower(powers: number[]): number | null {
  if (powers.length < 30) return null;
  let sum = 0;
  let acc = 0;
  let n = 0;
  for (let i = 0; i < powers.length; i++) {
    sum += powers[i]!;
    if (i >= 30) sum -= powers[i - 30]!;
    if (i >= 29) {
      acc += (sum / 30) ** 4;
      n++;
    }
  }
  return Math.pow(acc / n, 0.25);
}

export function computeStats(samples: Sample[], startedAt: number, endedAt: number): RideStats {
  const powers = samples.map((s) => s.powerW ?? 0);
  const realPowers = samples.filter((s) => s.powerW != null).map((s) => s.powerW!);
  const hrs = samples.filter((s) => s.heartRateBpm != null).map((s) => s.heartRateBpm!);
  const cads = samples.filter((s) => s.cadenceRpm != null && s.cadenceRpm > 0).map((s) => s.cadenceRpm!);
  let ascent = 0;
  for (let i = 1; i < samples.length; i++) {
    const dz = samples[i]!.altitudeM - samples[i - 1]!.altitudeM;
    if (dz > 0) ascent += dz;
  }
  const distanceM = samples.length ? samples[samples.length - 1]!.distanceM : 0;
  const movingS = samples.length;
  return {
    elapsedS: Math.max(0, Math.round((endedAt - startedAt) / 1000)),
    movingS,
    distanceM,
    ascentM: Math.round(ascent),
    avgPowerW: round(mean(realPowers)),
    maxPowerW: max(realPowers),
    normalizedPowerW: round(normalizedPower(powers)),
    avgHeartRate: round(mean(hrs)),
    maxHeartRate: max(hrs),
    avgCadence: round(mean(cads)),
    maxCadence: max(cads),
    avgSpeedMs: movingS ? distanceM / movingS : 0,
    maxSpeedMs: max(samples.map((s) => s.speedMs)) ?? 0,
    workKj: Math.round(powers.reduce((a, b) => a + b, 0) / 1000),
  };
}

/** Durations (s) used for power curves and personal bests. */
export const CURVE_DURATIONS = [1, 5, 10, 15, 30, 60, 120, 180, 300, 600, 1200, 1800, 2700, 3600, 5400, 7200];

/**
 * Mean-maximal power for each duration that fits in the ride.
 * Input is 1 Hz power (missing samples as 0).
 */
export function powerCurve(powers: number[], durations = CURVE_DURATIONS): Record<number, number> {
  const n = powers.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + (powers[i] ?? 0);
  const out: Record<number, number> = {};
  for (const d of durations) {
    if (d > n) break;
    let best = 0;
    for (let i = d; i <= n; i++) {
      const s = prefix[i]! - prefix[i - d]!;
      if (s > best) best = s;
    }
    out[d] = Math.round(best / d);
  }
  return out;
}

/** Cadence above which a short burst out of coasting is the legs catching the flywheel. */
export const CATCH_CADENCE_RPM = 140;
/** Longest such burst (s), and the coasting (zero power) needed either side of it. */
const CATCH_MAX_S = 10;
const CATCH_QUIET_S = 3;

/**
 * 1 Hz power with flywheel catches taken out, for power curves and bests.
 *
 * Coasting down a virtual descent, a smart trainer keeps its flywheel spinning
 * at road speed. Pedalling again, the legs spin up to 150+ rpm to catch it and
 * the trainer reads a big number for a few seconds (786 W, seen on a Neo 2T),
 * then it's back to coasting. A real sprint doesn't start and end at zero, so
 * a burst of at most 10 s, with 3 s of nothing either side and cadence over
 * 140 rpm, counts as zero here. The ride file keeps what the trainer said.
 */
export function powerForBests(power: readonly (number | null)[], cadence: readonly (number | null)[]): number[] {
  const p = power.map((v) => v ?? 0);
  const quiet = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (i >= 0 && i < p.length && p[i]! > 0) return false;
    return true;
  };
  for (let a = 0; a < p.length; ) {
    if (p[a]! <= 0) {
      a++;
      continue;
    }
    let b = a;
    while (b < p.length && p[b]! > 0) b++;
    let maxCad = 0;
    for (let i = a; i < b; i++) maxCad = Math.max(maxCad, cadence[i] ?? 0);
    const bounded = a >= CATCH_QUIET_S && b + CATCH_QUIET_S <= p.length;
    if (b - a <= CATCH_MAX_S && maxCad >= CATCH_CADENCE_RPM && bounded && quiet(a - CATCH_QUIET_S, a) && quiet(b, b + CATCH_QUIET_S))
      for (let i = a; i < b; i++) p[i] = 0;
    a = b;
  }
  return p;
}

/** Ramp-test FTP estimate: 75 % of best 1-minute power. */
export function rampTestFtp(powers: number[]): number | null {
  const c = powerCurve(powers, [60]);
  return c[60] ? Math.round(c[60] * 0.75) : null;
}

/** 20-minute test FTP estimate: 95 % of best 20-minute power. */
export function ftp20Estimate(powers: number[]): number | null {
  const c = powerCurve(powers, [1200]);
  return c[1200] ? Math.round(c[1200] * 0.95) : null;
}

/** FTP estimate for a finished FTP-test workout, or undefined for any other ride. */
export function ftpTestEstimate(workoutId: string | undefined, powers: number[]): number | null | undefined {
  if (workoutId === 'ramp-test') return rampTestFtp(powers);
  if (workoutId === 'ftp-20') return ftp20Estimate(powers);
  return undefined;
}
