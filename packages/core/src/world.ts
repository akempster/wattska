/**
 * The connected world: one road network where courses share roads and
 * branch at junctions (docs/world.md).
 *
 * Coordinates are metres, x east and z south, like RoutePath. Roads run from
 * one node to another and can be ridden either way. A course is a list of
 * legs (road + direction); `courseRoute` turns it into an ordinary Route with
 * ground positions, so everything that rides a Route rides a course.
 */
import { seededRandom } from './path.ts';
import type { Route, RoutePoint } from './route.ts';

export interface WorldNode {
  id: string;
  x: number;
  z: number;
  ele: number;
  /** Shown on signposts. */
  name?: string;
}

export interface RoadPoint {
  x: number;
  z: number;
  ele: number;
}

export interface Road {
  id: string;
  name: string;
  from: string;
  to: string;
  /** From `from` to `to`, about SPACING apart; first and last sit on the nodes. */
  pts: RoadPoint[];
  lengthM: number;
}

export interface Leg {
  road: string;
  reverse: boolean;
}

export interface Course {
  id: string;
  name: string;
  /** Every course starts and ends at the same node, so all of them loop. */
  legs: Leg[];
}

export interface World {
  id: string;
  name: string;
  nodes: WorldNode[];
  roads: Road[];
  courses: Course[];
}

const SPACING = 10;

// ------------------------------------------------------------- building roads

interface RoadSpec {
  id: string;
  name: string;
  from: string;
  to: string;
  /** Sideways wiggle, metres (biggest wave). */
  wiggle: number;
  /** Ups and downs on top of the climb from one node's height to the other's, metres. */
  bumps: number;
  /** Extra bends: higher means more, tighter turns. */
  twist?: number;
}

/**
 * A road between two nodes: a straight line bent by a few waves that vanish
 * at both ends, then measured and resampled every 10 m. Heights climb from
 * one node to the other with eased ends (roads meet junctions level), plus
 * bumps that also flatten out at the ends.
 */
function buildRoad(spec: RoadSpec, a: WorldNode, b: WorldNode, seed: number): Road {
  const rnd = seededRandom(seed);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len0 = Math.hypot(dx, dz);
  const ux = dx / len0;
  const uz = dz / len0;
  const twist = spec.twist ?? 1;
  const waves = [1, 2, 3, 5, 8].map((k, i) => ({
    k: k * twist,
    amp: (spec.wiggle / (1 + i * 1.4)) * (rnd() < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.4),
  }));
  // Trace finely, then resample by distance along the curve.
  const fine = Math.max(400, Math.ceil(len0 / 2));
  const fx: number[] = [];
  const fz: number[] = [];
  const fs: number[] = [0];
  for (let i = 0; i <= fine; i++) {
    const t = i / fine;
    // sin(kπt) is zero at both ends, so the road still starts and ends on its nodes.
    const side = waves.reduce((s, w) => s + w.amp * Math.sin(Math.round(w.k) * Math.PI * t), 0);
    fx.push(a.x + dx * t - uz * side);
    fz.push(a.z + dz * t + ux * side);
    if (i) fs.push(fs[i - 1]! + Math.hypot(fx[i]! - fx[i - 1]!, fz[i]! - fz[i - 1]!));
  }
  const L = fs[fine]!;
  const n = Math.max(2, Math.round(L / SPACING) + 1);
  const bumpK = [2, 3, 5].map((k) => ({ k, amp: spec.bumps * (0.4 + rnd() * 0.6) * (rnd() < 0.5 ? -1 : 1) }));
  const ease = Math.min(150, L / 4);
  // Grade profile of the main climb: ramps in and out over `ease` metres.
  const ramp = (s: number) => Math.min(1, s / ease, (L - s) / ease);
  let rampArea = 0;
  for (let i = 0; i < 400; i++) rampArea += ramp(((i + 0.5) / 400) * L) * (L / 400);
  const G = (b.ele - a.ele) / rampArea;
  const pts: RoadPoint[] = [];
  let j = 0;
  let climbed = 0;
  let lastS = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / (n - 1)) * L;
    while (j < fine - 1 && fs[j + 1]! < s) j++;
    const f = (s - fs[j]!) / Math.max(1e-9, fs[j + 1]! - fs[j]!);
    climbed += G * ramp((s + lastS) / 2) * (s - lastS);
    lastS = s;
    const t = s / L;
    // sin(kπt)·sin(πt) has zero slope at both ends.
    const bump = bumpK.reduce((h, w) => h + w.amp * Math.sin(w.k * Math.PI * t) * Math.sin(Math.PI * t), 0);
    pts.push({ x: fx[j]! + (fx[j + 1]! - fx[j]!) * f, z: fz[j]! + (fz[j + 1]! - fz[j]!) * f, ele: a.ele + climbed + bump });
  }
  pts[0] = { x: a.x, z: a.z, ele: a.ele };
  pts[n - 1] = { x: b.x, z: b.z, ele: b.ele };
  return { id: spec.id, name: spec.name, from: a.id, to: b.id, pts, lengthM: L };
}

// --------------------------------------------------------- the Neutron Valley

/**
 * A wheel, about 10 km across: the village in the middle, a ring of roads round the valley
 * (river, coast, foothills and a high pass), and four spokes back to the
 * village. Every course starts and finishes under the village arch.
 */
function neutronValley(): World {
  const nodes: WorldNode[] = [
    { id: 'village', x: 0, z: 0, ele: 40, name: 'Village' },
    { id: 'mill', x: 3000, z: 800, ele: 28, name: 'Mill bridge' },
    { id: 'harbour', x: 500, z: 3600, ele: 8, name: 'Harbour' },
    { id: 'willows', x: -2800, z: 900, ele: 32, name: 'Willows' },
    { id: 'beeches', x: -1800, z: -1600, ele: 150, name: 'Beeches' },
    { id: 'pass', x: 300, z: -3600, ele: 430, name: 'The pass' },
    { id: 'orchard', x: 2500, z: -1800, ele: 175, name: 'Orchard' },
  ];
  const specs: RoadSpec[] = [
    { id: 'mill-lane', name: 'Mill lane', from: 'village', to: 'mill', wiggle: 160, bumps: 6 },
    { id: 'estuary-road', name: 'Estuary road', from: 'mill', to: 'harbour', wiggle: 220, bumps: 4 },
    { id: 'coast-road', name: 'Coast road', from: 'harbour', to: 'willows', wiggle: 140, bumps: 22, twist: 1.6 },
    { id: 'willow-lane', name: 'Willow lane', from: 'willows', to: 'village', wiggle: 120, bumps: 5 },
    { id: 'old-drove', name: 'Old drove', from: 'village', to: 'beeches', wiggle: 130, bumps: 7 },
    { id: 'west-ramp', name: 'West ramp', from: 'beeches', to: 'pass', wiggle: 120, bumps: 6, twist: 1.8 },
    { id: 'east-ramp', name: 'East ramp', from: 'pass', to: 'orchard', wiggle: 150, bumps: 8, twist: 1.5 },
    { id: 'high-street', name: 'High street', from: 'village', to: 'orchard', wiggle: 110, bumps: 12 },
    { id: 'orchard-road', name: 'Orchard road', from: 'orchard', to: 'mill', wiggle: 170, bumps: 14 },
    { id: 'beech-hill', name: 'Beech hill', from: 'beeches', to: 'willows', wiggle: 150, bumps: 16 },
  ];
  // The map is drawn small above and scaled up: this sets the valley's size (~10 km across).
  const S = 1.4;
  for (const n of nodes) {
    n.x *= S;
    n.z *= S;
  }
  for (const r of specs) r.wiggle *= S;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roads = specs.map((s, i) => buildRoad(s, byId.get(s.from)!, byId.get(s.to)!, 0x9e3779b1 ^ (i * 7919)));
  const leg = (road: string, reverse = false): Leg => ({ road, reverse });
  const courses: Course[] = [
    { id: 'valley-river', name: 'River and coast', legs: [leg('mill-lane'), leg('estuary-road'), leg('coast-road'), leg('willow-lane')] },
    { id: 'valley-pass', name: 'Over the pass', legs: [leg('old-drove'), leg('west-ramp'), leg('east-ramp'), leg('high-street', true)] },
    { id: 'valley-orchard', name: 'Orchard circuit', legs: [leg('high-street'), leg('orchard-road'), leg('mill-lane', true)] },
    { id: 'valley-beeches', name: 'Beech hill', legs: [leg('old-drove'), leg('beech-hill'), leg('willow-lane')] },
    {
      id: 'valley-grand',
      name: 'Grand tour',
      legs: [leg('mill-lane'), leg('estuary-road'), leg('coast-road'), leg('beech-hill', true), leg('west-ramp'), leg('east-ramp'), leg('high-street', true)],
    },
  ];
  return { id: 'neutron-valley', name: 'Neutron Valley', nodes, roads, courses };
}

let valley: World | null = null;
/** The built-in world (built once). */
export function builtInWorld(): World {
  return (valley ??= neutronValley());
}

// ------------------------------------------------------------ helpers

export function roadById(world: World, id: string): Road {
  const r = world.roads.find((x) => x.id === id);
  if (!r) throw new Error(`no road ${id}`);
  return r;
}

/** Start and end node of a leg, in the direction ridden. */
export function legEnds(world: World, leg: Leg): { from: string; to: string } {
  const r = roadById(world, leg.road);
  return leg.reverse ? { from: r.to, to: r.from } : { from: r.from, to: r.to };
}

/** A leg's points in the direction ridden. */
export function legPoints(world: World, leg: Leg): RoadPoint[] {
  const pts = roadById(world, leg.road).pts;
  return leg.reverse ? [...pts].reverse() : pts;
}

/** Ways out of a node: every road touching it, in the direction leaving it. */
export function exits(world: World, node: string): Leg[] {
  const out: Leg[] = [];
  for (const r of world.roads) {
    if (r.from === node) out.push({ road: r.id, reverse: false });
    if (r.to === node) out.push({ road: r.id, reverse: true });
  }
  return out;
}

/** Heading (radians, atan2(dz, dx)) over the first ~40 m of a leg, or the last ~40 m when `atEnd`. */
export function legHeading(world: World, leg: Leg, atEnd = false): number {
  const p = legPoints(world, leg);
  const k = Math.min(p.length - 1, 4);
  const [a, b] = atEnd ? [p[p.length - 1 - k]!, p[p.length - 1]!] : [p[0]!, p[k]!];
  return Math.atan2(b.z - a.z, b.x - a.x);
}

/**
 * Lay legs end to end as one Route, resampled every 10 m, with ground
 * positions on each point so 3D views draw it where the roads are.
 */
export function legsRoute(world: World, legs: Leg[], id: string, name: string, loop: boolean): Route {
  const raw: RoadPoint[] = [];
  for (const leg of legs) {
    const pts = legPoints(world, leg);
    raw.push(...(raw.length ? pts.slice(1) : pts));
  }
  const s: number[] = [0];
  for (let i = 1; i < raw.length; i++) s.push(s[i - 1]! + Math.hypot(raw[i]!.x - raw[i - 1]!.x, raw[i]!.z - raw[i - 1]!.z));
  const total = s[s.length - 1]!;
  // A loop's last point is its first again: leave it off so the route wraps.
  const n = loop ? Math.max(2, Math.round(total / SPACING)) : Math.max(2, Math.floor(total / SPACING) + 1);
  const points: RoutePoint[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = i * SPACING;
    while (j < raw.length - 2 && s[j + 1]! < d) j++;
    const f = Math.max(0, Math.min(1, (d - s[j]!) / Math.max(1e-9, s[j + 1]! - s[j]!)));
    const a = raw[j]!;
    const b = raw[j + 1]!;
    points.push({ d, ele: +(a.ele + (b.ele - a.ele) * f).toFixed(2), x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f });
  }
  return {
    id,
    name,
    points,
    spacingM: SPACING,
    lengthM: loop ? n * SPACING : points[n - 1]!.d,
    loop,
    geo: false,
    source: 'synthetic',
    world: world.id,
  };
}

export function courseRoute(world: World, course: Course): Route {
  const km = Math.round(course.legs.reduce((a, l) => a + roadById(world, l.road).lengthM, 0) / 1000);
  return legsRoute(world, course.legs, course.id, `${world.name}: ${course.name} · ${km} km`, true);
}

/** The built-in world's courses as Routes. */
export function worldCourseRoutes(): Route[] {
  const w = builtInWorld();
  return w.courses.map((c) => courseRoute(w, c));
}
