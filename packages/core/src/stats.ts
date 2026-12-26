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

/** Nothing recorded for longer than this (s) is a rest; a shorter gap is only an uneven clock. */
const REST_S = 3;

/** When each sample was recorded, in whole seconds as a FIT file has it. */
export const clockS = (samples: readonly Pick<Sample, 't'>[]): number[] => samples.map((s) => Math.floor(s.t / 1000));

/** Seconds missing before sample `i` because the ride was paused (or two rides were joined). */
function restBefore(t: readonly number[] | undefined, i: number): number {
  const gap = t && i > 0 ? t[i]! - t[i - 1]! : 0;
  return gap > REST_S ? Math.round(gap) - 1 : 0;
}

/**
 * Mean power over the 30 s up to each sample. `t` (s) says when each was recorded: the mean falls
 * away over a rest. In the ride's first 30 s it's the mean so far.
 */
export function rolling30(powers: readonly (number | null)[], t?: readonly number[]): Float64Array {
  const out = new Float64Array(powers.length);
  const win = new Float64Array(30);
  let n = 0;
  let sum = 0;
  const push = (w: number) => {
    sum += w - win[n % 30]!;
    win[n++ % 30] = w;
  };
  for (let i = 0; i < powers.length; i++) {
    for (let r = Math.min(30, restBefore(t, i)); r > 0; r--) push(0);
    push(powers[i] ?? 0);
    out[i] = Math.max(0, sum) / Math.min(n, 30);
  }
  return out;
}

/**
 * Normalized Power: 30 s rolling mean, raised to the 4th power, averaged, 4th root.
 * The rolling mean falls away over a rest (`t`, as above), but the rest itself isn't
 * averaged in, as NP goes with the time spent riding.
 */
export function normalizedPower(powers: readonly number[], t?: readonly number[]): number | null {
  if (powers.length < 30) return null;
  const full = rolling30(powers, t).subarray(29);
  return Math.pow(full.reduce((a, m) => a + m ** 4, 0) / full.length, 0.25);
}

/** A lone second this far (W) above one and a half times the seconds either side of it isn't legs. */
const SPIKE_W = 300;

/**
 * Power without false readings: one second far above both its neighbours, brought down to the higher
 * of them. A real sprint, however sudden, lasts longer than a second.
 */
export function withoutSpikes(powers: readonly number[]): number[] {
  return powers.map((w, i) => {
    const beside = Math.max(powers[i - 1] ?? 0, powers[i + 1] ?? 0);
    return powers.length > 1 && w > 1.5 * beside + SPIKE_W ? beside : w;
  });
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
    maxPowerW: max(withoutSpikes(realPowers)),
    normalizedPowerW: round(normalizedPower(powers, clockS(samples))),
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
 * Mean-maximal power for each duration that fits in the riding.
 * Input is 1 Hz power (missing samples as 0). `t` (s) says when each second was ridden:
 * a rest counts as no power, so efforts either side of one don't join up. A false reading of one second is left out.
 */
export function powerCurve(powers: readonly number[], durations = CURVE_DURATIONS, t?: readonly number[]): Record<number, number> {
  // A rest as long as the longest effort already keeps its two sides apart.
  const longest = Math.max(0, ...durations);
  const clean = withoutSpikes(powers);
  const prefix = [0];
  for (let i = 0; i < powers.length; i++) {
    const before = prefix.at(-1)!;
    for (let r = Math.min(longest, restBefore(t, i)); r > 0; r--) prefix.push(before);
    prefix.push(before + (clean[i] ?? 0));
  }
  const n = prefix.length - 1;
  const out: Record<number, number> = {};
  for (const d of durations) {
    if (d > powers.length) break;
    let best = 0;
    for (let i = d; i <= n; i++) {
      const s = prefix[i]! - prefix[i - d]!;
      if (s > best) best = s;
    }
    out[d] = Math.round(best / d);
  }
  return out;
}

/** Ramp-test FTP estimate: 75 % of best 1-minute power. */
export function rampTestFtp(powers: readonly number[], t?: readonly number[]): number | null {
  const c = powerCurve(powers, [60], t);
  return c[60] ? Math.round(c[60] * 0.75) : null;
}

/** 20-minute test FTP estimate: 95 % of best 20-minute power. */
export function ftp20Estimate(powers: readonly number[], t?: readonly number[]): number | null {
  const c = powerCurve(powers, [1200], t);
  return c[1200] ? Math.round(c[1200] * 0.95) : null;
}

/**
 * The heart-rate cap held a ramp test back, so it says nothing about FTP. The 20 minutes of the other test
 * have no target for the cap to lower.
 */
export const testHeldBack = (w: { id: string; hrCapped?: boolean } | undefined): boolean => w?.id === 'ramp-test' && !!w.hrCapped;

/** FTP estimate for a finished FTP-test workout, or undefined for any other ride. */
export function ftpTestEstimate(workoutId: string | undefined, powers: readonly number[], t?: readonly number[]): number | null | undefined {
  if (workoutId === 'ramp-test') return rampTestFtp(powers, t);
  if (workoutId === 'ftp-20') return ftp20Estimate(powers, t);
  return undefined;
}
