/**
 * Where across the road the rider is. Offsets are metres from the centre
 * line, positive to the right (the 3D view's convention). The road is 6 m
 * wide; the rider keeps to the left lane by default.
 *
 * Two ways to steer:
 *  - lanes: Left/Right move one lane at a time;
 *  - racing line: follow the best line on its own. Slowly that's the shortest one, cutting to the
 *    inside of bends; at speed it's the straightest, out wide, in to the apex and out wide again.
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
 * The racing line when riding slowly, one offset per route point: the shortest way along the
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

/** How strongly the fast line is drawn back to the rider's usual lane: enough to get there about 150 m from a bend. */
const HOMING = 1e-4;
/** How hard the fast line works to open out its sharpest part, over how many rounds, and the least any point counts. */
const SHARP = 0.5;
const ROUNDS = 6;
const LEAST = 0.05;
/** A sharper turn than this between two road points is the rider turning round, not a bend (rad). */
const NOT_A_BEND = 1.2;

/** The fast line over part of a route: one offset per route point from point `from` on (past the end of a loop, it carries on round). */
export interface LineWindow {
  from: number;
  line: Float32Array;
}

/**
 * The racing line at speed: the line whose sharpest part is as gentle as it can be while
 * staying within LINE_MAX of the centre, so the most speed can be carried. Into a bend it
 * starts from the outside edge, clips the inside at the apex, and runs out to the outside again.
 *
 * The line's own bend at a point is the road's (k), a little more on the inside where the
 * radius is smaller (k²·o), plus how the offset itself curves (o''). The sum of its squares is
 * made as small as it goes, one point at a time.
 *
 * Works on `count` points from `from` (all of them by default): it takes too long to do a whole
 * route at once during a ride.
 */
export function fastLine(route: Route, path: RoutePath, from = 0, count = path.x.length): LineWindow {
  const total = path.x.length;
  const loop = route.loop;
  const first = loop ? from : Math.max(0, Math.min(total - 1, from));
  const n = loop ? count : Math.min(count, total - first);
  const home = LANES[DEFAULT_LANE]!;
  const out = new Float32Array(n).fill(home);
  if (n < 5) return { from: first, line: out };
  const x = (i: number) => path.x[(((first + i) % total) + total) % total]!;
  const z = (i: number) => path.z[(((first + i) % total) + total) % total]!;
  // Per point, in metres of offset: the road's bend, and the pull of the point's own offset.
  const bend = new Float64Array(n);
  const own = new Float64Array(n).fill(-2);
  for (let i = 1; i < n - 1; i++) {
    let turn = Math.atan2(z(i + 1) - z(i), x(i + 1) - x(i)) - Math.atan2(z(i) - z(i - 1), x(i) - x(i - 1));
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (Math.abs(turn) > NOT_A_BEND) turn = 0;
    bend[i] = turn * route.spacingM;
    own[i] = turn * turn - 2;
  }
  /** The line's bend at point i (0 at either end). */
  const r = (i: number) => (i < 1 || i > n - 2 ? 0 : bend[i]! + out[i - 1]! + own[i]! * out[i]! + out[i + 1]!);
  // How much each point's bend counts. Counting them all alike would stay outside nearly all the
  // way round a long hairpin; counting the sharpest most opens that part out, which takes the apex.
  const w = new Float64Array(n).fill(1);
  const now = new Float64Array(n);
  for (let round = 0; round < ROUNDS; round++) {
    for (let it = 0; it < 400; it++) {
      let moved = 0;
      for (let i = 0; i < n; i++) {
        const before = w[Math.max(0, i - 1)]!;
        const after = w[Math.min(n - 1, i + 1)]!;
        const g = before * r(i - 1) + w[i]! * own[i]! * r(i) + after * r(i + 1) + HOMING * (out[i]! - home);
        const h = before + w[i]! * own[i]! * own[i]! + after + HOMING;
        // Over-relaxed: gets there in far fewer passes.
        const o = Math.max(-LINE_MAX, Math.min(LINE_MAX, out[i]! - (1.6 * g) / h));
        moved = Math.max(moved, Math.abs(o - out[i]!));
        out[i] = o;
      }
      if (moved < 1e-3) break;
    }
    for (let i = 0; i < n; i++) now[i] = Math.abs(r(i));
    for (let i = 0; i < n; i++) {
      // Against the sharpest the line gets within a bend's length of here.
      let most = 1e-6;
      for (let j = Math.max(0, i - 10); j <= Math.min(n - 1, i + 10); j++) most = Math.max(most, now[j]!);
      w[i] = Math.max(LEAST, w[i]! * Math.pow(now[i]! / most, SHARP));
    }
  }
  return { from: first, line: out };
}

/** Points of fast line kept behind the rider, worked out at a time, and left ahead before working out more. */
const BEHIND = 30;
const AT_A_TIME = 230;
const TO_SPARE = 40;

/** The fast line near the rider, worked out a couple of kilometres at a time as they go. */
export class FastLine {
  private win: LineWindow | null = null;
  private route: Route;
  private path: RoutePath;

  constructor(route: Route, path: RoutePath) {
    this.route = route;
    this.path = path;
  }

  /** Offset at distance d (on a loop, the whole distance ridden). */
  at(d: number): number {
    const f = Math.max(0, d / this.route.spacingM);
    const end = this.route.loop ? Infinity : this.path.x.length;
    const i = Math.min(end - 1, Math.floor(f));
    const w = this.win;
    const near = w && (i >= w.from + BEHIND / 2 || (w.from <= 0 && i >= w.from)) && (i < w.from + w.line.length - TO_SPARE || (w.from + w.line.length >= end && i < end));
    const { from, line } = near ? w : (this.win = fastLine(this.route, this.path, Math.max(0, i - BEHIND), AT_A_TIME));
    const a = line[i - from]!;
    const b = line[Math.min(line.length - 1, i - from + 1)]!;
    return a + (b - a) * Math.min(1, f - i);
  }
}

/** Below this speed the racing line is the shortest one, and above FAST_MS the straightest; between, some of each (m/s). */
const SLOW_MS = 4;
const FAST_MS = 12;

/** How much of the fast line to take at a speed (0 to 1). */
export function fastShare(speedMs: number): number {
  const t = Math.max(0, Math.min(1, (speedMs - SLOW_MS) / (FAST_MS - SLOW_MS)));
  return t * t * (3 - 2 * t);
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

const MAX_DRIFT_MS = 2;
/** Close to the racing line (m), it can be followed as fast as it crosses the road: about 3 m/s through a hairpin at 45 km/h. */
const ON_LINE_M = 1;

/**
 * Move `current` towards `target` across the road. You can only drift
 * sideways while rolling: about 1.6 m/s at 36 km/h, nothing when stopped.
 */
export function steerToward(current: number, target: number, speedMs: number, dt: number, onLine = false): number {
  const follow = onLine && Math.abs(target - current) < ON_LINE_M;
  const rate = follow ? 0.3 * speedMs : Math.min(MAX_DRIFT_MS, 0.16 * speedMs);
  const step = rate * dt;
  const d = target - current;
  return Math.abs(d) <= step ? target : current + Math.sign(d) * step;
}
