/**
 * Where across the road the rider is. Offsets are metres from the centre
 * line, positive to the right (the 3D view's convention). The road is 6 m
 * wide; the rider keeps to the left lane by default.
 *
 * Two ways to steer:
 *  - lanes: Left/Right move one lane at a time;
 *  - racing line: follow the shortest line on its own, cutting to the inside of bends.
 * Steering by hand while on the racing line hands control back to lanes.
 *
 * Position across the road is for the views only: it does not change the
 * distance ridden, so records and ghosts stay comparable.
 */
import type { RoutePath } from './path.ts';
import type { Route } from './route.ts';

export const LANES: readonly number[] = [-2.2, -1.2, -0.2, 0.8, 1.8];
export const DEFAULT_LANE = 1;
/** How far the racing line may go towards either edge. */
const LINE_MAX = 2.2;

export function clampLane(i: number): number {
  return Math.max(0, Math.min(LANES.length - 1, Math.round(i)));
}

/** The lane closest to an offset. */
export function nearestLane(offsetM: number): number {
  let best = 0;
  for (let i = 1; i < LANES.length; i++) if (Math.abs(LANES[i]! - offsetM) < Math.abs(LANES[best]! - offsetM)) best = i;
  return best;
}

/**
 * The racing line, one offset per route point: the shortest way along the
 * road while staying within LINE_MAX of the centre. It is found like a
 * string pulled taut between the road edges, so it cuts to the inside of
 * bends, swings wide between them, and runs straight where it can.
 */
export function racingLine(route: Route, path: RoutePath): Float32Array {
  const n = path.x.length;
  const out = new Float32Array(n);
  if (n < 3) return out;
  const loop = route.loop;
  const at = (i: number) => (loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  // Unit normal pointing right of the direction of travel.
  const nx = new Float32Array(n);
  const nz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = at(i - 1);
    const b = at(i + 1);
    const h = Math.atan2(path.z[b]! - path.z[a]!, path.x[b]! - path.x[a]!);
    nx[i] = -Math.sin(h);
    nz[i] = Math.cos(h);
  }
  // Gauss-Seidel relaxation: each point moves to the middle of its
  // neighbours, then back within the road. Long, gentle bends need many
  // passes; it stops early once nothing moves.
  const first = loop ? 0 : 1;
  const last = loop ? n : n - 1;
  for (let it = 0; it < 3000; it++) {
    let moved = 0;
    for (let i = first; i < last; i++) {
      const a = at(i - 1);
      const b = at(i + 1);
      const mx = (path.x[a]! + nx[a]! * out[a]! + path.x[b]! + nx[b]! * out[b]!) / 2;
      const mz = (path.z[a]! + nz[a]! * out[a]! + path.z[b]! + nz[b]! * out[b]!) / 2;
      const o = Math.max(-LINE_MAX, Math.min(LINE_MAX, (mx - path.x[i]!) * nx[i]! + (mz - path.z[i]!) * nz[i]!));
      moved = Math.max(moved, Math.abs(o - out[i]!));
      out[i] = o;
    }
    if (moved < 2e-3) break;
  }
  // Round off the corners where the string meets an edge.
  const smooth = new Float32Array(n);
  const k = Math.max(1, Math.round(15 / route.spacingM));
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = -k; j <= k; j++) {
      const q = loop ? at(i + j) : i + j;
      if (q < 0 || q >= n) continue;
      s += out[q]!;
      c++;
    }
    smooth[i] = s / c;
  }
  return smooth;
}

/** Racing-line offset at distance d. */
export function racingLineAt(route: Route, line: Float32Array, d: number): number {
  const n = line.length;
  if (!n) return 0;
  const L = route.lengthM;
  const dd = route.loop ? ((d % L) + L) % L : Math.max(0, Math.min(L, d));
  const f = dd / route.spacingM;
  let i = Math.floor(f);
  let j = i + 1;
  if (route.loop) {
    i %= n;
    j %= n;
  } else {
    i = Math.min(i, n - 1);
    j = Math.min(j, n - 1);
  }
  const t = f - Math.floor(f);
  return line[i]! + (line[j]! - line[i]!) * t;
}

/**
 * Move `current` towards `target` across the road. You can only drift
 * sideways while rolling: about 1.6 m/s at 36 km/h, nothing when stopped.
 */
export function steerToward(current: number, target: number, speedMs: number, dt: number): number {
  const rate = Math.min(2, 0.16 * speedMs);
  const step = rate * dt;
  const d = target - current;
  return Math.abs(d) <= step ? target : current + Math.sign(d) * step;
}
