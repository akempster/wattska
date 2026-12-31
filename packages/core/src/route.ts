/**
 * Routes: a distance-indexed elevation profile, optionally with lat/long.
 * Points are resampled to a fixed spacing so look-ups are O(1).
 */
import { freeRideRoute } from './nav.ts';
import { allWorlds, worldCourseRoutes } from './world.ts';

export interface RoutePoint {
  /** Distance from start, metres. */
  d: number;
  /** Elevation, metres. */
  ele: number;
  lat?: number;
  lon?: number;
  /** Ground position (m, x east, z south) on routes laid out in a world. */
  x?: number;
  z?: number;
  /** Height of the ground there (m), where that isn't `ele`: just after a junction (see legsRoute). */
  y?: number;
}

export interface Route {
  id: string;
  name: string;
  /** Resampled points, evenly spaced by `spacingM`, first at d = 0. */
  points: RoutePoint[];
  spacingM: number;
  lengthM: number;
  /** Ride wraps around at the end (synthetic loops). */
  loop: boolean;
  /** True when lat/long are real-world coordinates. */
  geo: boolean;
  source: 'synthetic' | 'gpx' | 'fit';
  /** Set on courses in a connected world (docs/world.md): the world's id. */
  world?: string;
  /**
   * A ride road in a world: where the course's start/finish line falls on it
   * (each time the course's first leg begins). A plain loop's line is at 0.
   */
  lapLinesM?: number[];
  /** A ride road in a world: the lines of its timed climbs and sprints, in order. */
  segmentLines?: { d: number; name: string; kind: 'climb' | 'sprint'; end: boolean }[];
  /** Out and back along one road (endlessRoute): where it ends and the rider turns round, half way along `lengthM`. */
  turnsBackAtM?: number;
  /** A ride road in a world: where the rider turned round and went back the way they came, in order. */
  turns?: RouteTurn[];
}

/** A turn in the road: from `d` on, the route runs back along itself. Turns are at least two points apart. */
export interface RouteTurn {
  d: number;
  ele: number;
  y?: number;
  x: number;
  z: number;
  /** Direction of travel on the way in (radians); on the way out it is the opposite. */
  heading: number;
}

/** A view easing towards the turn never quite gets there: this close counts as turned. */
const TURN_EPS_M = 0.05;

/** The turns either side of distance d: the last one made and the next one coming. */
export function turnsAround(route: Route, d: number): { last: RouteTurn | null; next: RouteTurn | null } {
  let last: RouteTurn | null = null;
  for (const t of route.turns ?? []) {
    if (t.d > d + TURN_EPS_M) return { last, next: t };
    last = t;
  }
  return { last, next: null };
}

export interface RouteSummary {
  id: string;
  name: string;
  lengthM: number;
  ascentM: number;
  maxGrade: number;
  loop: boolean;
  geo: boolean;
  source: Route['source'];
}

const EARTH_R = 6371008.8;
const rad = (x: number) => (x * Math.PI) / 180;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function wrap(route: Route, d: number): number {
  if (route.loop) return ((d % route.lengthM) + route.lengthM) % route.lengthM;
  return Math.min(Math.max(d, 0), route.lengthM);
}

function sampleIndex(route: Route, d: number): [number, number, number] {
  const x = wrap(route, d) / route.spacingM;
  const n = route.points.length;
  let i = Math.floor(x);
  if (i >= n - 1) {
    if (route.loop) return [n - 1, 0, x - (n - 1)];
    return [n - 2, n - 1, 1];
  }
  return [i, i + 1, x - i];
}

type Height = (p: { ele: number; y?: number }) => number;

function heightAlong(route: Route, d: number, of: Height): number {
  if (route.turns?.length) {
    // Between a turn and the road point next to it, not across the turn.
    const { last, next } = turnsAround(route, d);
    const k = Math.floor(d / route.spacingM);
    const a = last && last.d > k * route.spacingM ? last : route.points[k];
    const b = next && next.d < (k + 1) * route.spacingM ? next : route.points[k + 1];
    if (a && b && (a === last || b === next)) return of(a) + (of(b) - of(a)) * Math.max(0, Math.min(1, (d - a.d) / Math.max(1e-6, b.d - a.d)));
  }
  const [i, j, f] = sampleIndex(route, d);
  const a = of(route.points[i]!);
  const b = of(route.points[j]!);
  return a + (b - a) * f;
}

export const elevationAt = (route: Route, d: number): number => heightAlong(route, d, (p) => p.ele);

/** Height of the ground where the rider is drawn at distance d: `elevationAt`, but for just after a junction. For 3D views only. */
export const groundAt = (route: Route, d: number): number => heightAlong(route, d, (p) => p.y ?? p.ele);

export function positionAt(route: Route, d: number): { lat: number; lon: number } | null {
  if (!route.geo) return null;
  const [i, j, f] = sampleIndex(route, d);
  const p = route.points[i]!;
  const q = route.points[j]!;
  if (p.lat == null || q.lat == null || p.lon == null || q.lon == null) return null;
  return { lat: p.lat + (q.lat - p.lat) * f, lon: p.lon + (q.lon - p.lon) * f };
}

/**
 * Grade (fraction) at distance d, averaged over a window centred slightly
 * ahead of the rider so resistance changes are smooth and anticipate the road.
 */
export function gradeAt(route: Route, d: number, windowM = 20, aheadM = 5): number {
  const c = d + aheadM;
  let a = c - windowM / 2;
  let b = c + windowM / 2;
  if (route.turns?.length) {
    // Uphill one way is downhill the other: keep to this side of a turn.
    const { last, next } = turnsAround(route, d);
    if ((last && a < last.d) || (next && b > next.d)) {
      if (last) a = Math.max(a, last.d);
      if (next) b = Math.min(b, next.d - 2 * TURN_EPS_M);
      if (b - a < 1) a = b - 1;
      return (elevationAt(route, b) - elevationAt(route, a)) / (b - a);
    }
  }
  if (!route.loop && (a < 0 || b > route.lengthM)) {
    const a2 = Math.max(0, Math.min(a, route.lengthM - windowM));
    const b2 = Math.min(route.lengthM, a2 + windowM);
    if (b2 - a2 < 1) return 0;
    return (elevationAt(route, b2) - elevationAt(route, a2)) / (b2 - a2);
  }
  return (elevationAt(route, b) - elevationAt(route, a)) / windowM;
}

export function summarise(route: Route): RouteSummary {
  let ascent = 0;
  let maxGrade = 0;
  const pts = route.points;
  for (let i = 1; i < pts.length; i++) {
    const dz = pts[i]!.ele - pts[i - 1]!.ele;
    if (dz > 0) ascent += dz;
  }
  for (let d = 0; d < route.lengthM; d += 50) maxGrade = Math.max(maxGrade, gradeAt(route, d, 100, 0));
  return {
    id: route.id,
    name: route.name,
    lengthM: route.lengthM,
    ascentM: Math.round(ascent),
    maxGrade: +maxGrade.toFixed(3),
    loop: route.loop,
    geo: route.geo,
    source: route.source,
  };
}

/** Moving-average smoothing over a window in metres. */
export function smoothElevation(points: RoutePoint[], spacingM: number, windowM: number, loop = false): RoutePoint[] {
  const half = Math.max(1, Math.round(windowM / spacingM / 2));
  const n = points.length;
  return points.map((p, i) => {
    let sum = 0;
    let cnt = 0;
    for (let k = -half; k <= half; k++) {
      let j = i + k;
      if (loop) j = (j + n) % n;
      else if (j < 0 || j >= n) continue;
      sum += points[j]!.ele;
      cnt++;
    }
    return { ...p, ele: sum / cnt };
  });
}

/** Resample an irregular polyline (with cumulative distance) to fixed spacing. */
export function resample(raw: RoutePoint[], spacingM: number): RoutePoint[] {
  if (raw.length < 2) throw new Error('route needs at least two points');
  const total = raw[raw.length - 1]!.d;
  const out: RoutePoint[] = [];
  let j = 0;
  for (let d = 0; d <= total + 1e-6; d += spacingM) {
    while (j < raw.length - 2 && raw[j + 1]!.d < d) j++;
    const a = raw[j]!;
    const b = raw[j + 1]!;
    const span = b.d - a.d;
    const f = span > 0 ? Math.min(1, Math.max(0, (d - a.d) / span)) : 0;
    const p: RoutePoint = { d, ele: a.ele + (b.ele - a.ele) * f };
    if (a.lat != null && b.lat != null && a.lon != null && b.lon != null) {
      p.lat = a.lat + (b.lat - a.lat) * f;
      p.lon = a.lon + (b.lon - a.lon) * f;
    }
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- GPX import

export interface TrackPoint {
  lat: number;
  lon: number;
  ele?: number;
}

/** Minimal GPX parser (trkpt and rtept), no DOM required. */
export function parseGpx(xml: string): { name?: string; points: TrackPoint[] } {
  const nameMatch = /<name>\s*(?:<!\[CDATA\[)?([^<\]]*)/i.exec(xml);
  const points: TrackPoint[] = [];
  const re = /<(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = m[2]!;
    const lat = Number(/\blat\s*=\s*["']([^"']+)["']/.exec(attrs)?.[1]);
    const lon = Number(/\blon\s*=\s*["']([^"']+)["']/.exec(attrs)?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleStr = m[4] ? /<ele>\s*([^<]+)<\/ele>/i.exec(m[4])?.[1] : undefined;
    const ele = eleStr != null ? Number(eleStr) : undefined;
    points.push({ lat, lon, ele: Number.isFinite(ele) ? ele : undefined });
  }
  return { name: nameMatch?.[1]?.trim() || undefined, points };
}

export interface BuildOptions {
  spacingM?: number;
  /** Elevation smoothing window (m). GPS altitude is noisy; DEM correction comes later. */
  smoothM?: number;
  /** Clamp grade to ±maxGrade after smoothing. */
  maxGrade?: number;
}

/** Turn raw track points into a resampled, smoothed Route. */
export function buildRoute(
  id: string,
  name: string,
  track: TrackPoint[],
  source: Route['source'],
  opts: BuildOptions = {},
): Route {
  const spacingM = opts.spacingM ?? 10;
  const smoothM = opts.smoothM ?? 120;
  const maxGrade = opts.maxGrade ?? 0.25;
  const raw: RoutePoint[] = [];
  let d = 0;
  let lastEle = track.find((p) => p.ele != null)?.ele ?? 0;
  for (let i = 0; i < track.length; i++) {
    const p = track[i]!;
    if (i > 0) {
      const q = track[i - 1]!;
      const step = haversine(q.lat, q.lon, p.lat, p.lon);
      if (step < 0.5) continue; // drop duplicates / jitter
      if (step > 2000) continue; // drop GPS teleports
      d += step;
    }
    if (p.ele != null) lastEle = p.ele;
    raw.push({ d, ele: lastEle, lat: p.lat, lon: p.lon });
  }
  if (raw.length < 2 || d < 100) throw new Error('track is too short');
  let pts = resample(raw, spacingM);
  pts = smoothElevation(pts, spacingM, smoothM);
  // Clamp unrealistic grades by limiting per-step elevation change.
  for (let i = 1; i < pts.length; i++) {
    const lim = maxGrade * spacingM;
    const dz = pts[i]!.ele - pts[i - 1]!.ele;
    if (Math.abs(dz) > lim) pts[i]!.ele = pts[i - 1]!.ele + Math.sign(dz) * lim;
  }
  return {
    id,
    name,
    points: pts,
    spacingM,
    lengthM: pts[pts.length - 1]!.d,
    loop: false,
    geo: true,
    source,
  };
}

// ------------------------------------------------------- riding past the end

/** Ends this close (m, and as a share of the length) make a round trip: people trim their recordings near home. */
const ROUND_TRIP_GAP_M = 200;
const ROUND_TRIP_GAP_SHARE = 0.05;
/** More height than this (m) between the ends isn't GPS drift. */
const ROUND_TRIP_RISE_M = 30;

/**
 * An imported route as it's ridden, so there is always road ahead: one that comes back to its start goes
 * round again, and any other turns back at its end. The stored route stays as it is.
 */
export function endlessRoute(route: Route): Route {
  const { points, spacingM } = route;
  if (route.loop || route.world || points.length < 3) return route;
  const a = points[0]!;
  const z = points.at(-1)!;
  const n = points.length;
  const at = (ps: RoutePoint[]) => ps.map((p, i) => ({ ...p, d: i * spacingM }));
  if (route.geo && a.lat != null && a.lon != null && z.lat != null && z.lon != null) {
    const gap = haversine(a.lat, a.lon, z.lat, z.lon);
    const rise = z.ele - a.ele;
    if (gap <= Math.min(ROUND_TRIP_GAP_M, route.lengthM * ROUND_TRIP_GAP_SHARE) && Math.abs(rise) <= ROUND_TRIP_RISE_M) {
      // The drift in height is spread along the way, so the ends meet without a step.
      const level = points.map((p, i) => ({ ...p, ele: p.ele - (rise * i) / (n - 1) }));
      const steps = Math.round(gap / spacingM);
      const closing = Array.from({ length: Math.max(0, steps - 1) }, (_, i): RoutePoint => {
        const f = (i + 1) / steps;
        return { d: 0, ele: a.ele, lat: z.lat! + (a.lat! - z.lat!) * f, lon: z.lon! + (a.lon! - z.lon!) * f };
      });
      const all = at([...(steps === 0 ? level.slice(0, -1) : level), ...closing]);
      return { ...route, points: all, lengthM: all.length * spacingM, loop: true };
    }
  }
  const all = at([...points, ...points.slice(1, -1).reverse()]);
  return { ...route, points: all, lengthM: all.length * spacingM, loop: true, turnsBackAtM: (n - 1) * spacingM };
}

// ----------------------------------------------------------- built-in routes

/** The built-in routes: each world's courses, both ways round, and its free ride. */
export function syntheticRoutes(): Route[] {
  return allWorlds().flatMap((w) => [...worldCourseRoutes(w), freeRideRoute(w)]);
}
