/**
 * Turns the road the rider is on into trainer commands, and limits how often
 * they are sent so the trainer's control point is never flooded.
 */

export type RideMode = 'sim' | 'erg' | 'resistance' | 'workout';

export interface TrainerFeel {
  /** Percentage of the real gradient sent to the trainer (0–100). */
  difficultyPct: number;
  /** Most negative gradient sent (e.g. -0.08); lets the trainer motor on descents. */
  minGrade: number;
  /** Largest gradient sent (e.g. 0.20). */
  maxGrade: number;
}

export const DEFAULT_FEEL: TrainerFeel = { difficultyPct: 50, minGrade: -0.08, maxGrade: 0.2 };

/** Gradient (fraction) to send to the trainer for a given road gradient. */
export function trainerGrade(roadGrade: number, feel: TrainerFeel): number {
  // Difficulty scales climbs only. Descents go through in full (down to
  // minGrade) so the trainer's motor can spin the flywheel and you can coast,
  // as other apps do; halving them made the Neo brake to a stop.
  const g = roadGrade > 0 ? roadGrade * (feel.difficultyPct / 100) : roadGrade;
  return Math.min(feel.maxGrade, Math.max(feel.minGrade, g));
}

export interface SimParams {
  /** Fraction, e.g. 0.05. */
  grade: number;
  crr: number;
  /** Wind resistance coefficient in kg/m (= ½·ρ·CdA). */
  cw: number;
  windMs: number;
}

export type TrainerCommand =
  | { kind: 'sim'; params: SimParams }
  | { kind: 'erg'; watts: number }
  | { kind: 'resistance'; pct: number };

function same(a: TrainerCommand, b: TrainerCommand): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'sim' && b.kind === 'sim')
    return (
      Math.abs(a.params.grade - b.params.grade) < 0.002 &&
      Math.abs(a.params.crr - b.params.crr) < 0.0002 &&
      Math.abs(a.params.cw - b.params.cw) < 0.01 &&
      Math.abs(a.params.windMs - b.params.windMs) < 0.2
    );
  if (a.kind === 'erg' && b.kind === 'erg') return Math.abs(a.watts - b.watts) < 1;
  if (a.kind === 'resistance' && b.kind === 'resistance') return Math.abs(a.pct - b.pct) < 0.5;
  return false;
}

/**
 * Decides whether a new command should be sent.
 * - A mode change or a change past the threshold is sent at most every `minIntervalMs`.
 * - An unchanged command is re-sent every `keepaliveMs` (some trainers forget).
 */
export class CommandThrottle {
  private last: TrainerCommand | null = null;
  private lastAt = -Infinity;
  private readonly minIntervalMs: number;
  private readonly keepaliveMs: number;
  constructor(minIntervalMs = 750, keepaliveMs = 10000) {
    this.minIntervalMs = minIntervalMs;
    this.keepaliveMs = keepaliveMs;
  }

  offer(cmd: TrainerCommand, nowMs: number): boolean {
    const elapsed = nowMs - this.lastAt;
    const changed = !this.last || !same(this.last, cmd);
    const modeChanged = !this.last || this.last.kind !== cmd.kind;
    if ((changed && (elapsed >= this.minIntervalMs || modeChanged)) || elapsed >= this.keepaliveMs) {
      this.last = cmd;
      this.lastAt = nowMs;
      return true;
    }
    return false;
  }

  reset(): void {
    this.last = null;
    this.lastAt = -Infinity;
  }
}
