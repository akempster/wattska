/**
 * A route laid out flat on the ground, for 3D views.
 *
 * Real-world routes (GPX/FIT) use their GPS track, projected to metres around
 * the start. Synthetic routes only have distance and elevation, so they get a
 * made-up but stable winding road: the same route always has the same shape,
 * loops close on themselves, and the road is exactly as long as the route.
 *
 * Coordinates: x east, z south (so a right-handed, y-up 3D scene can use them
 * directly), metres. One entry per route point.
 */
import { turnsAround, type Route } from './route.ts';

export interface RoutePath {
  x: Float64Array;
  z: Float64Array;
}

export interface PathPose {
  x: number;
  z: number;
  /** Direction of travel, radians: atan2(dz, dx). */
  heading: number;
}

/** Stable 32-bit hash of a string (FNV-1a). */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small deterministic PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function routePath(route: Route): RoutePath {
  const n = route.points.length;
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  const p0 = route.points[0];
  if (p0?.x != null && p0.z != null) {
    // Laid out in a world: the route already knows where it is.
    for (let i = 0; i < n; i++) {
      x[i] = route.points[i]!.x ?? 0;
      z[i] = route.points[i]!.z ?? 0;
    }
    return { x, z };
  }
  if (route.geo && p0?.lat != null && p0.lon != null) {
    // Equirectangular around the start: plenty accurate over a ride's few tens of km.
    const R = 6371008.8;
    const k = Math.cos((p0.lat * Math.PI) / 180);
    for (let i = 0; i < n; i++) {
      const p = route.points[i]!;
      x[i] = (((p.lon ?? p0.lon) - p0.lon) * Math.PI * R * k) / 180;
      z[i] = (-((p.lat ?? p0.lat) - p0.lat) * Math.PI * R) / 180;
    }
    return { x, z };
  }
  const rnd = seededRandom(hash(route.id));
  return route.loop ? loopPath(route, rnd, x, z) : meanderPath(route, rnd, x, z);
}

/** A wobbly closed loop, scaled so its length is the route length. */
function loopPath(route: Route, rnd: () => number, x: Float64Array, z: Float64Array): RoutePath {
  const n = route.points.length;
  const L = route.lengthM;
  // Trace the shape finely, measure it, then sample it by distance.
  const fine = Math.max(2000, n * 4);
  const ph = [rnd(), rnd(), rnd(), rnd()].map((v) => v * Math.PI * 2);
  const a2 = 0.12 + rnd() * 0.1;
  const a3 = 0.08 + rnd() * 0.08;
  const a5 = 0.03 + rnd() * 0.04;
  const a9 = 0.01 + rnd() * 0.015;
  const stretch = 0.75 + rnd() * 0.25;
  const fx = new Float64Array(fine + 1);
  const fz = new Float64Array(fine + 1);
  const fs = new Float64Array(fine + 1);
  for (let i = 0; i <= fine; i++) {
    const th = (i / fine) * Math.PI * 2;
    const r = 1 + a2 * Math.sin(2 * th + ph[0]!) + a3 * Math.sin(3 * th + ph[1]!) + a5 * Math.sin(5 * th + ph[2]!) + a9 * Math.sin(9 * th + ph[3]!);
    fx[i] = Math.cos(th) * r;
    fz[i] = Math.sin(th) * r * stretch;
    if (i) fs[i] = fs[i - 1]! + Math.hypot(fx[i]! - fx[i - 1]!, fz[i]! - fz[i - 1]!);
  }
  const scale = L / fs[fine]!;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const want = (route.points[i]!.d % L) / scale;
    while (j < fine - 1 && fs[j + 1]! < want) j++;
    const f = (want - fs[j]!) / Math.max(1e-9, fs[j + 1]! - fs[j]!);
    // Start at the origin.
    x[i] = (fx[j]! + (fx[j + 1]! - fx[j]!) * f - fx[0]!) * scale;
    z[i] = (fz[j]! + (fz[j + 1]! - fz[j]!) * f - fz[0]!) * scale;
  }
  return { x, z };
}

/** An open road that meanders: its heading is a sum of slow waves. */
function meanderPath(route: Route, rnd: () => number, x: Float64Array, z: Float64Array): RoutePath {
  const n = route.points.length;
  const waves = [
    { amp: 0.5 + rnd() * 0.4, len: 2500 + rnd() * 2000, ph: rnd() * 6.28 },
    { amp: 0.25 + rnd() * 0.2, len: 700 + rnd() * 500, ph: rnd() * 6.28 },
    { amp: 0.08 + rnd() * 0.08, len: 180 + rnd() * 120, ph: rnd() * 6.28 },
  ];
  const base = rnd() * Math.PI * 2;
  const headingAt = (d: number) => base + waves.reduce((h, w) => h + w.amp * Math.sin((d / w.len) * Math.PI * 2 + w.ph), 0);
  for (let i = 1; i < n; i++) {
    const a = route.points[i - 1]!.d;
    const b = route.points[i]!.d;
    const h = headingAt((a + b) / 2);
    x[i] = x[i - 1]! + Math.cos(h) * (b - a);
    z[i] = z[i - 1]! + Math.sin(h) * (b - a);
  }
  return { x, z };
}

/** Where on the ground distance `d` is, and which way the road points there. */
export function pathPose(route: Route, path: RoutePath, d: number): PathPose {
  if (route.turnsBackAtM != null) return poseOutAndBack(route, path, d, route.turnsBackAtM);
  return (route.turns?.length ? poseByTurn(route, path, d) : null) ?? poseOnPath(route, path, d);
}

/** On a road ridden out and back: as if it were one-way, facing the other way on the return. */
function poseOutAndBack(route: Route, path: RoutePath, d: number, endM: number): PathPose {
  const len = route.lengthM;
  const on = ((d % len) + len) % len;
  const n = Math.round(endM / route.spacingM) + 1;
  const p = poseOnPath({ lengthM: endM, spacingM: route.spacingM, loop: false }, path, Math.min(on, len - on), n);
  return on > endM ? { ...p, heading: p.heading + Math.PI } : p;
}

/** Close to where the rider turned round: the way in and the way out are kept apart. Null elsewhere. */
function poseByTurn(route: Route, path: RoutePath, d: number): PathPose | null {
  const { last, next } = turnsAround(route, d);
  const sp = route.spacingM;
  if (!(last && d - last.d < 2 * sp) && !(next && next.d - d < 2 * sp)) return null;
  const from = last?.d ?? -Infinity;
  const to = next?.d ?? Infinity;
  const point = (k: number) => {
    const kd = k * sp;
    return k >= 0 && k < path.x.length && kd > from && kd < to ? { d: kd, x: path.x[k]!, z: path.z[k]! } : null;
  };
  type Knot = { d: number; x: number; z: number; heading: number };
  const out = (t: NonNullable<typeof last>): Knot => ({ ...t, heading: t.heading + Math.PI });
  const knot = (k: number): Knot | null => {
    const p = point(k);
    if (!p) return null;
    const a = point(k - 1) ?? (last && last.d > p.d - sp ? last : p);
    const b = point(k + 1) ?? (next && next.d < p.d + sp ? next : p);
    return { ...p, heading: Math.atan2(b.z - a.z, b.x - a.x) };
  };
  const k = Math.floor(d / sp);
  const a = knot(k) ?? (last ? out(last) : null);
  const b = knot(k + 1) ?? next;
  if (!a || !b) return null;
  const f = Math.max(0, Math.min(1, (d - a.d) / Math.max(1e-6, b.d - a.d)));
  return {
    x: a.x + (b.x - a.x) * f,
    z: a.z + (b.z - a.z) * f,
    heading: a.heading + Math.atan2(Math.sin(b.heading - a.heading), Math.cos(b.heading - a.heading)) * f,
  };
}

function poseOnPath(route: Pick<Route, 'lengthM' | 'spacingM' | 'loop'>, path: RoutePath, d: number, n = path.x.length): PathPose {
  const L = route.lengthM;
  const dd = route.loop ? ((d % L) + L) % L : Math.max(0, Math.min(L, d));
  const fx = dd / route.spacingM;
  let i = Math.floor(fx);
  let j = i + 1;
  if (route.loop) {
    i = ((i % n) + n) % n;
    j = (i + 1) % n;
  } else {
    i = Math.min(Math.max(0, i), n - 2);
    j = i + 1;
  }
  const f = Math.max(0, Math.min(1, fx - Math.floor(fx)));
  const at = (k: number) => (route.loop ? ((k % n) + n) % n : Math.max(0, Math.min(n - 1, k)));
  // A smooth curve through the points (Catmull–Rom), so tight bends and junction turns
  // are round rather than a chain of 10 m straights.
  const h = at(i - 1);
  const m = at(j + 1);
  // On a loop the last point joins back to the first, which may be a short hop: keep that straight.
  const smooth = !route.loop || (i !== n - 1 && j !== 0);
  const cr = (p0: number, p1: number, p2: number, p3: number) =>
    0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
  const x = smooth ? cr(path.x[h]!, path.x[i]!, path.x[j]!, path.x[m]!) : path.x[i]! + (path.x[j]! - path.x[i]!) * f;
  const z = smooth ? cr(path.z[h]!, path.z[i]!, path.z[j]!, path.z[m]!) : path.z[i]! + (path.z[j]! - path.z[i]!) * f;
  // Heading over a few points for a steadier camera, blended between points so it turns smoothly.
  const k = Math.max(1, Math.round(10 / route.spacingM));
  const headingAt = (c: number) => {
    const a = at(c - k);
    const b = at(c + k);
    return Math.atan2(path.z[b]! - path.z[a]!, path.x[b]! - path.x[a]!);
  };
  const h0 = headingAt(i);
  const h1 = headingAt(j);
  const heading = h0 + Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)) * f;
  return { x, z, heading };
}
