/**
 * Max heart rate from ride data: a ride's peak is the highest heart rate held
 * for a few seconds (so a strap glitch doesn't count), and a new peak above the
 * rider's max is only ever offered, never applied: the rider approves it.
 */
import { hrZone } from './profile.ts';

/** Readings outside this are strap noise. */
const MIN_BPM = 40;
const MAX_BPM = 230;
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
    if (v == null || !(v >= MIN_BPM && v <= MAX_BPM)) {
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
    if (v == null || !(v >= MIN_BPM && v <= MAX_BPM)) continue;
    const z = hrZone(v, maxHrBpm);
    if (z != null) out[Math.floor(z) - 1]!++;
  }
  return out;
}
