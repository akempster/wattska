/**
 * Max heart rate from ride data: a ride's peak is the highest heart rate held
 * for a few seconds (so a strap glitch doesn't count), and a new peak above the
 * rider's max is only ever offered, never applied: the rider approves it.
 */
import { hrZone } from './profile.ts';

/** Readings outside this are strap noise. */
const MIN_BPM = 40;
const MAX_BPM = 230;
/** A heart rate that isn't strap noise. */
function sane(v: number | null | undefined): v is number {
  return v != null && v >= MIN_BPM && v <= MAX_BPM;
}

/** Lowest peak worth offering as a max (as the profile allows). */
export const MIN_MAX_HR = 120;
/** A peak must last this long (samples, about 1 a second). */
export const PEAK_HOLD_S = 5;

/** Highest heart rate held for `hold` samples in a row, or null if there's none. */
export function peakHr(hr: readonly (number | null | undefined)[], hold = PEAK_HOLD_S): number | null {
  let best: number | null = null;
  // Sliding minimum over the last `hold` samples; a gap or a bad reading starts it again.
  const win: number[] = [];
  for (const v of hr) {
    if (!sane(v)) {
      win.length = 0;
      continue;
    }
    win.push(v);
    if (win.length > hold) win.shift();
    if (win.length === hold) {
      const m = Math.min(...win);
      if (best == null || m > best) best = m;
    }
  }
  return best == null ? null : Math.round(best);
}

/**
 * A max heart rate to offer: the observed peak when it beats the rider's max
 * (or there is none yet) and beats a peak they already turned down.
 */
export function maxHrToOffer(observed: number | null | undefined, current: number | undefined, declined?: number): number | null {
  // An easy ride's peak says nothing about the max (and the profile takes 120–230).
  if (observed == null || observed < MIN_MAX_HR) return null;
  if (current != null && observed <= current) return null;
  if (declined != null && observed <= declined) return null;
  return observed;
}

/** The highest peak across rides (with which ride it was), from their stored facts. */
export function bestRideHr(rides: readonly { id: string; date?: string; facts?: { maxHrBpm?: number } }[]): { bpm: number; id: string; date?: string } | null {
  let best: { bpm: number; id: string; date?: string } | null = null;
  for (const r of rides) {
    const b = r.facts?.maxHrBpm;
    if (b != null && (!best || b > best.bpm)) best = { bpm: b, id: r.id, ...(r.date ? { date: r.date } : {}) };
  }
  return best;
}

/** Seconds in each heart-rate zone 1–5 (see `hrZone`), from 1 Hz samples. Below zone 1 counts as zone 1. */
export function hrZoneSeconds(hr: readonly (number | null | undefined)[], maxHrBpm: number): number[] {
  const out = [0, 0, 0, 0, 0];
  for (const v of hr) {
    if (!sane(v)) continue;
    const z = hrZone(v, maxHrBpm);
    if (z != null) out[Math.floor(z) - 1]!++;
  }
  return out;
}

/** Heart-rate drift needs this many usable seconds (after the warm-up) to mean anything. */
export const DRIFT_MIN_S = 20 * 60;
/** The first minutes are left out: heart rate is still settling. */
export const DRIFT_WARMUP_S = 5 * 60;

export interface HrDrift {
  /** How much power per heartbeat fell from the first half to the second, in % (positive = drift). */
  pct: number;
  first: { powerW: number; hrBpm: number };
  second: { powerW: number; hrBpm: number };
}

/**
 * Aerobic decoupling (Pa:HR): power per beat in the first half against the second,
 * from 1 Hz samples, after a warm-up. Only seconds with both pedalling power and a
 * sane heart rate count. Under about 5 % on a steady ride means the aerobic base held up.
 * Null when there's too little to go on.
 */
export function hrDrift(samples: readonly { powerW: number | null; heartRateBpm: number | null }[]): HrDrift | null {
  const use = samples
    .slice(DRIFT_WARMUP_S)
    .filter((s) => s.powerW != null && s.powerW > 0 && sane(s.heartRateBpm));
  if (use.length < DRIFT_MIN_S) return null;
  const half = Math.floor(use.length / 2);
  const avg = (xs: typeof use) => ({
    powerW: xs.reduce((a, s) => a + s.powerW!, 0) / xs.length,
    hrBpm: xs.reduce((a, s) => a + s.heartRateBpm!, 0) / xs.length,
  });
  const first = avg(use.slice(0, half));
  const second = avg(use.slice(half));
  const ef1 = first.powerW / first.hrBpm;
  const ef2 = second.powerW / second.hrBpm;
  const round = (v: { powerW: number; hrBpm: number }) => ({ powerW: Math.round(v.powerW), hrBpm: Math.round(v.hrBpm) });
  return { pct: Math.round(((ef1 - ef2) / ef1) * 1000) / 10, first: round(first), second: round(second) };
}
