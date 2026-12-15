/**
 * Routes: a distance-indexed elevation profile, optionally with lat/long.
 * Points are resampled to a fixed spacing so look-ups are O(1).
 */
import { freeRideRoute } from './nav.ts';
import { worldCourseRoutes } from './world.ts';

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

export function elevationAt(route: Route, d: number): number {
  const [i, j, f] = sampleIndex(route, d);
  const a = route.points[i]!.ele;
  const b = route.points[j]!.ele;
  return a + (b - a) * f;
}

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
  const a = c - windowM / 2;
  const b = c + windowM / 2;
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

// ---------------------------------------------------------- synthetic routes

function synthetic(id: string, name: string, lengthM: number, eleFn: (d: number) => number): Route {
  const spacingM = 10;
  const points: RoutePoint[] = [];
  for (let d = 0; d < lengthM; d += spacingM) points.push({ d, ele: eleFn(d) });
  return { id, name, points, spacingM, lengthM, loop: true, geo: false, source: 'synthetic' };
}

/**
 * A loop described as [length m, grade %] pieces. A final piece of `closeM`
 * brings the road back to its starting height, and the grade is smoothed
 * over ~120 m so changes ramp in rather than step.
 */
function segmented(id: string, name: string, pieces: [number, number][], closeM: number, baseEle = 50): Route {
  const spacingM = 10;
  const net = pieces.reduce((a, [len, g]) => a + (len * g) / 100, 0);
  const all: [number, number][] = [...pieces, [closeM, (-net / closeM) * 100]];
  const raw: number[] = [];
  for (const [len, g] of all) for (let i = 0; i < Math.round(len / spacingM); i++) raw.push(g / 100);
  // Circular moving average keeps the total climb, so the loop still closes.
  const half = 6;
  const n = raw.length;
  const smooth = raw.map((_, i) => {
    let sum = 0;
    for (let k = -half; k <= half; k++) sum += raw[(i + k + n) % n]!;
    return sum / (2 * half + 1);
  });
  const points: RoutePoint[] = [];
  let ele = baseEle;
  for (let i = 0; i < n; i++) {
    points.push({ d: i * spacingM, ele: +ele.toFixed(2) });
    ele += smooth[i]! * spacingM;
  }
  return { id, name, points, spacingM, lengthM: n * spacingM, loop: true, geo: false, source: 'synthetic' };
}

/** The built-in routes: the classic standalone loops, then the connected world's courses. */
export function syntheticRoutes(): Route[] {
  return [...classicRoutes(), ...worldCourseRoutes(), freeRideRoute()];
}

function classicRoutes(): Route[] {
  return [
    synthetic('flat', 'Flat loop · 10 km', 10000, () => 20),
    synthetic('rolling', 'Rolling hills · 20 km', 20000, (d) => {
      const x = (d / 20000) * Math.PI * 2;
      return 60 + 18 * Math.sin(x * 5) + 6 * Math.sin(x * 11 + 1) + 2 * Math.sin(x * 23 + 2);
    }),
    synthetic('climb', 'The Climb · 6 km at 5%', 16000, (d) => {
      // 3 km flat, 6 km at 5 %, 1 km plateau, 6 km descent back down.
      if (d < 3000) return 50;
      if (d < 9000) return 50 + (d - 3000) * 0.05;
      if (d < 10000) return 350;
      return 350 - (d - 10000) * 0.05;
    }),
    // About an hour each at ~30 km/h, with different characters.
    segmented(
      'valley',
      'Valley loop · 30 km',
      [[5000, 0.5], [3000, 3], [2000, -1], [4000, 0], [2500, 4.5], [1500, 1], [3000, -3], [4000, 0.3]],
      5000,
    ),
    segmented(
      'coast',
      'Coast road · 36 km, short sharp kickers',
      [[4000, 0], [600, 7], [800, -4], [5000, 0.5], [400, 8], [1000, -3], [6000, 0], [800, 6], [1500, -2.5], [5000, 0.3], [500, 7.5], [1200, -3]],
      9200,
      10,
    ),
    segmented(
      'two-climbs',
      'Two climbs · 32 km (4 % and 6 %)',
      [[3000, 0], [4000, 4], [3000, -4], [3000, 0], [4000, 6], [1000, 1], [5000, -4.5]],
      9000,
    ),
    segmented('repeats', 'Hill repeats · 8 km loop (2 km at 7 %)', [[1500, 0], [2000, 7], [500, 1], [2000, -6]], 2000),
    synthetic('ramble', 'Endurance ramble · 40 km, gentle', 40000, (d) => {
      const x = (d / 40000) * Math.PI * 2;
      return 80 + 25 * Math.sin(x * 3) + 8 * Math.sin(x * 7 + 1) + 3 * Math.sin(x * 17 + 2);
    }),
  ];
}
