/**
 * Ghosts: a past ride (yours or your best) or a steady-power pace bot riding
 * the same route alongside you. A ghost is a distance-over-moving-time track;
 * the ride engine compares it with the rider at the same moving time.
 */
import { advance, type PhysicsParams } from './physics.ts';
import { gradeAt, type Route } from './route.ts';
import type { GhostState } from './snapshot.ts';

export interface GhostTrack {
  id: string;
  label: string;
  kind: GhostState['kind'];
  /** Moving time (s), increasing. */
  t: number[];
  /** Distance (m) at each t, never decreasing. */
  d: number[];
}

/** Gaps longer than this between records are pauses and are taken out of the ghost's clock. */
const PAUSE_GAP_S = 5;

/**
 * Build a ghost from a recorded ride's time and distance streams (as decoded
 * from its FIT file). Pauses are removed so it lines up with moving time.
 */
export function ghostFromRecords(
  meta: Pick<GhostTrack, 'id' | 'label' | 'kind'>,
  times: number[],
  distances: (number | null)[],
): GhostTrack | null {
  const t: number[] = [];
  const d: number[] = [];
  let clock = 0;
  let prevT: number | null = null;
  for (let i = 0; i < times.length; i++) {
    const dist = distances[i];
    const ti = times[i];
    if (dist == null || ti == null || !Number.isFinite(dist)) continue;
    if (prevT != null) {
      const dt = ti - prevT;
      clock += dt > PAUSE_GAP_S || dt < 0 ? 1 : dt;
    }
    prevT = ti;
    const last = d.length ? d[d.length - 1]! : 0;
    t.push(clock);
    d.push(Math.max(last, dist));
  }
  if (t.length < 2 || d[d.length - 1]! <= 0) return null;
  // Start at zero so a ride that began mid-record still lines up.
  const d0 = d[0]!;
  return { ...meta, t, d: d.map((x) => x - d0) };
}

/**
 * A bot that holds a steady power over the route with the rider's own
 * physics, from a standing start. Ends at the route's length (or `maxM`).
 */
export function paceBot(route: Route, powerW: number, phys: PhysicsParams, maxM = route.lengthM, maxS = 6 * 3600): GhostTrack {
  const t = [0];
  const d = [0];
  let v = 0;
  let dist = 0;
  const dt = 1;
  for (let s = 1; s <= maxS && dist < maxM; s++) {
    v = advance(v, powerW, gradeAt(route, dist), dt, phys);
    dist = Math.min(maxM, dist + v * dt);
    t.push(s);
    d.push(dist);
  }
  return { id: `bot-${powerW}`, label: `${powerW} W bot`, kind: 'bot', t, d };
}

/** Index of the last element <= x in an increasing array (or -1). */
function floorIndex(a: number[], x: number): number {
  let lo = 0;
  let hi = a.length - 1;
  if (!a.length || x < a[0]!) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid]! <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The ghost's distance after `tS` seconds of moving time (it stays at its finish afterwards). */
export function ghostDistanceAt(g: GhostTrack, tS: number): number {
  const i = floorIndex(g.t, tS);
  if (i < 0) return g.d[0]!;
  if (i >= g.t.length - 1) return g.d[g.d.length - 1]!;
  const f = (tS - g.t[i]!) / (g.t[i + 1]! - g.t[i]!);
  return g.d[i]! + (g.d[i + 1]! - g.d[i]!) * f;
}

/** When the ghost reached distance `dM`, or null if it never got that far. */
export function ghostTimeAt(g: GhostTrack, dM: number): number | null {
  const last = g.d[g.d.length - 1]!;
  if (dM > last) return null;
  // First index where d >= dM.
  let lo = 0;
  let hi = g.d.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (g.d[mid]! >= dM) hi = mid;
    else lo = mid + 1;
  }
  if (lo === 0) return g.t[0]!;
  const d0 = g.d[lo - 1]!;
  const d1 = g.d[lo]!;
  const f = d1 > d0 ? (dM - d0) / (d1 - d0) : 0;
  return g.t[lo - 1]! + (g.t[lo]! - g.t[lo - 1]!) * f;
}

/**
 * Where the ghost is and how far ahead it is, in seconds (positive = ghost
 * ahead). The gap is time-based: how much earlier the ghost passed the
 * rider's current spot. Past the ghost's finish, it's estimated from the
 * distance gap at the rider's speed.
 */
export function ghostState(g: GhostTrack, movingS: number, riderDistM: number, riderSpeedMs: number): GhostState {
  const distanceM = ghostDistanceAt(g, movingS);
  const passedAt = ghostTimeAt(g, riderDistM);
  const gapS = passedAt != null ? movingS - passedAt : (distanceM - riderDistM) / Math.max(riderSpeedMs, 3);
  return { id: g.id, label: g.label, kind: g.kind, distanceM, gapS: Math.round(gapS * 10) / 10 };
}

/** Shrink a track for sending: keep a point every `stepS` seconds (and the last). */
export function thinGhost(g: GhostTrack, stepS = 5): GhostTrack {
  const t: number[] = [];
  const d: number[] = [];
  let next = 0;
  for (let i = 0; i < g.t.length; i++) {
    if (g.t[i]! >= next || i === g.t.length - 1) {
      t.push(Math.round(g.t[i]! * 10) / 10);
      d.push(Math.round(g.d[i]! * 10) / 10);
      next = g.t[i]! + stepS;
    }
  }
  return { ...g, t, d };
}
