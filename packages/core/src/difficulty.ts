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
