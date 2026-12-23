/**
 * The trainer difficulty a ride was ridden at. It can change mid-ride, so it's kept as steps along
 * the ride: from `fromM` on, the hills felt `pct` of their real steepness. Null where they weren't
 * felt at all: ERG, a workout, or a trainer that wasn't there or wasn't taking commands.
 */
export interface DifficultyStep {
  /** Ride distance (m). */
  fromM: number;
  pct: number | null;
}

const MAX_STEPS = 500;

/** Add a step if the difficulty changed. Several changes on the same metre leave only the last. */
export function addDifficulty(steps: DifficultyStep[], fromM: number, pct: number | null): void {
  const at = Math.round(fromM);
  if (steps.length && steps.at(-1)!.pct === pct) return;
  if (steps.at(-1)?.fromM === at) steps.pop();
  if (steps.length && steps.at(-1)!.pct === pct) return;
  steps.push({ fromM: at, pct });
}

/** Steps as one short string for an upload URL: "0:50;812:100;900:-". */
export function encodeDifficulty(steps: readonly DifficultyStep[]): string {
  return steps
    .slice(0, MAX_STEPS)
    .map((s) => `${s.fromM}:${s.pct ?? '-'}`)
    .join(';');
}

/** The reverse of encodeDifficulty; empty if any of it is malformed or out of order. */
export function parseDifficulty(raw: unknown): DifficultyStep[] {
  if (typeof raw !== 'string' || !raw || raw.length > 20_000) return [];
  const out: DifficultyStep[] = [];
  for (const part of raw.split(';').slice(0, MAX_STEPS)) {
    const m = /^(\d{1,8}):(\d{1,3}|-)$/.exec(part);
    if (!m) return [];
    const fromM = Number(m[1]);
    const pct = m[2] === '-' ? null : Number(m[2]);
    if ((pct != null && pct > 100) || (out.length && fromM <= out.at(-1)!.fromM)) return [];
    out.push({ fromM, pct });
  }
  return out;
}

/** A trainer that dropped out for less than this (m), or took this long to get its first gradient, doesn't spoil a climb or a lap. */
const DROPOUT_M = 100;

/**
 * The stretches ridden with the hills at their real steepness, [from, to] in ride distance. A short
 * dropout of the trainer counts as part of them; a lower setting never does, however short.
 */
export function fullStretches(steps: readonly DifficultyStep[], endM: number): [number, number][] {
  const out: [number, number][] = [];
  let bridge = true; // nothing but a dropout since the last full stretch (or the start)
  for (let i = 0; i < steps.length; i++) {
    const { fromM, pct } = steps[i]!;
    if (pct == null) continue;
    if (pct !== 100) {
      bridge = false;
      continue;
    }
    const toM = Math.min(endM, steps[i + 1]?.fromM ?? endM);
    const last = out.at(-1);
    const sinceM = last?.[1] ?? 0;
    if (bridge && fromM - sinceM <= DROPOUT_M) {
      if (last) last[1] = toM;
      else out.push([0, toM]);
    } else out.push([fromM, toM]);
    bridge = true;
  }
  return out.filter(([a, b]) => b > a);
}

/** Metres climbed along those stretches, from a ride's samples. */
export function fullAscent(distanceM: readonly (number | null)[], altitudeM: readonly (number | null)[], steps: readonly DifficultyStep[]): number {
  const full = fullStretches(steps, Infinity);
  let up = 0;
  let prev: { d: number; alt: number } | null = null;
  for (let i = 0; i < distanceM.length; i++) {
    const d = distanceM[i];
    const alt = altitudeM[i];
    if (d == null || alt == null) continue;
    const from = prev;
    if (from && alt > from.alt && full.some(([a, b]) => from.d >= a - 1 && d <= b + 1)) up += alt - from.alt;
    prev = { d, alt };
  }
  return Math.round(up);
}
