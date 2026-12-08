/**
 * Climbs on a route: stretches that keep going up, for callouts, summit
 * flags and zooming the profile view out to show a whole climb.
 */
import { elevationAt, type Route } from './route.ts';

export interface Climb {
  startM: number;
  endM: number;
  lengthM: number;
  ascentM: number;
  /** Average grade (fraction). */
  avgGrade: number;
  /** Steepest 100 m (fraction). */
  maxGrade: number;
}

export interface ClimbOptions {
  /** Grade over a step that counts as climbing. */
  minGrade?: number;
  /** Ignore climbs shorter or lower than these. */
  minLengthM?: number;
  minAscentM?: number;
  /** A dip or flat this long doesn't end a climb. */
  maxBreakM?: number;
}

const STEP_M = 50;

/** Find the climbs on a route, in order. On loops, climbs don't wrap past the end. */
export function findClimbs(route: Route, opts: ClimbOptions = {}): Climb[] {
  const minGrade = opts.minGrade ?? 0.025;
  const minLength = opts.minLengthM ?? 400;
  const minAscent = opts.minAscentM ?? 15;
  const maxBreak = opts.maxBreakM ?? 150;
  const n = Math.floor(route.lengthM / STEP_M);
  const ele = Array.from({ length: n + 1 }, (_, i) => elevationAt(route, Math.min(route.lengthM, i * STEP_M)));
  const out: Climb[] = [];
  let start = -1;
  let lastUp = -1;
  const close = (endIdx: number) => {
    const startM = start * STEP_M;
    const endM = endIdx * STEP_M;
    const ascent = ele[endIdx]! - ele[start]!;
    if (endM - startM >= minLength && ascent >= minAscent) {
      let maxGrade = 0;
      for (let i = start; i + 2 <= endIdx; i++) maxGrade = Math.max(maxGrade, (ele[i + 2]! - ele[i]!) / (2 * STEP_M));
      out.push({ startM, endM, lengthM: endM - startM, ascentM: ascent, avgGrade: ascent / (endM - startM), maxGrade });
    }
    start = -1;
  };
  for (let i = 0; i < n; i++) {
    const up = (ele[i + 1]! - ele[i]!) / STEP_M >= minGrade;
    if (up) {
      if (start < 0) start = i;
      lastUp = i + 1;
    } else if (start >= 0 && (i + 1 - lastUp) * STEP_M > maxBreak) {
      close(lastUp);
    }
  }
  if (start >= 0) close(lastUp);
  return out;
}

export interface ClimbAhead extends Climb {
  /** Distance to the start (0 once on the climb). */
  toStartM: number;
  /** Distance left to the top. */
  toTopM: number;
  onClimb: boolean;
  /** Absolute ride distances of this occurrence (loops repeat climbs every lap). */
  absStartM: number;
  absEndM: number;
}

/** The climb you're on, or the next one within `withinM`. Handles laps on loops. */
export function climbAhead(route: Route, climbs: Climb[], d: number, withinM = 2000): ClimbAhead | null {
  if (!climbs.length) return null;
  const laps = route.loop ? [Math.floor(d / route.lengthM), Math.floor(d / route.lengthM) + 1] : [0];
  for (const lap of laps) {
    const off = lap * route.lengthM;
    for (const c of climbs) {
      const s = c.startM + off;
      const e = c.endM + off;
      if (e <= d) continue;
      if (s - d > withinM) return null;
      const onClimb = d >= s;
      return { ...c, absStartM: s, absEndM: e, onClimb, toStartM: onClimb ? 0 : s - d, toTopM: e - d };
    }
  }
  return null;
}
