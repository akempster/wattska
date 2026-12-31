/**
 * The connected world: one road network where courses share roads and
 * branch at junctions (docs/world.md).
 *
 * Coordinates are metres, x east and z south, like RoutePath. Roads run from
 * one node to another and can be ridden either way. A course is a list of
 * legs (road + direction); `courseRoute` turns it into an ordinary Route with
 * ground positions, so everything that rides a Route rides a course.
 */
import type { Segment } from './segments.ts';
import { seededRandom } from './path.ts';
import type { Route, RoutePoint, RouteTurn } from './route.ts';
import { SHOP_DOOR_FROM_END_M } from './shops.ts';

export interface WorldNode {
  id: string;
  x: number;
  z: number;
  ele: number;
  /** Shown on signposts. */
  name?: string;
  /** Where a ring road crosses a road into this place (a node id). */
  gateTo?: string;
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
  /** Where its hairpin bends turn (the corners the zigzag is rounded from), if it has any. */
  hairpins?: { x: number; z: number }[];
  /** Part of the ring road round this place (a node id). */
  ringOf?: string;
  /** A bike shop's lane (the shop's id): a short dead end off a junction, always open, never taken by itself. */
  shop?: string;
}

export interface Leg {
  road: string;
  reverse: boolean;
  /** Ridden from this far along it (m), when a ride began or turned round part way; else from its start. */
  fromM?: number;
  /** Ridden only this far along it: the rider turned round here, and the next leg is the same road back. */
  toM?: number;
}

export interface Course {
  id: string;
  name: string;
  /** Every course starts and ends at the same node, so all of them loop. */
  legs: Leg[];
  /** A retired course: the one that took its place. */
  replacedBy?: string;
}

export interface World {
  id: string;
  name: string;
  nodes: WorldNode[];
  roads: Road[];
  courses: Course[];
  /** Ways round that aren't courses (no bests, no ghosts, not offered), so a ride there is still recorded: the ring road. */
  tracks: Course[];
  /** Courses no longer offered, kept so old rides of them still count (roads ridden, first times round). Read through olddata.ts. */
  retired?: Course[];
  /** Keys of the roads open from the start (exploration.ts), and the course they make. */
  startRoads: readonly string[];
  startCourse: string;
  /** How much a road is worth seeing, by key, set by hand: sights and character that can't be worked out from its shape. 1 if left out. */
  appeal: Readonly<Record<string, number>>;
  /** Timed climbs and sprints (segments.ts). */
  segments?: readonly Segment[];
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
  /**
   * Hairpins: between fractions `from` and `to` of the way, the road zigzags across the
   * slope in `turns` + 1 traverses `width` metres wide, joined by hairpin bends of radius
   * HAIRPIN_R (replaces the wiggle there).
   */
  zigzag?: { from: number; to: number; turns: number; width: number };
}

/** Radius of a hairpin bend (m): tight, but the 10 m road points still draw it round. */
export const HAIRPIN_R = 26;

/**
 * A line through `pts` with every corner rounded to radius `r` (less where the straights
 * are too short), finely sampled (about every 2 m).
 */
function filleted(pts: { x: number; z: number }[], r: number): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  const line = (a: { x: number; z: number }, b: { x: number; z: number }) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
    for (let i = out.length ? 1 : 0; i <= n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n });
  };
  let from = pts[0]!;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1]!;
    const v = pts[i]!;
    const q = pts[i + 1]!;
    const l1 = Math.hypot(v.x - p.x, v.z - p.z);
    const l2 = Math.hypot(q.x - v.x, q.z - v.z);
    const u1 = { x: (v.x - p.x) / l1, z: (v.z - p.z) / l1 };
    const u2 = { x: (q.x - v.x) / l2, z: (q.z - v.z) / l2 };
    const turn = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.z * u2.z)));
    if (turn < 0.01) continue;
    const cut = Math.min(r * Math.tan(turn / 2), l1 * 0.45, l2 * 0.45);
    const rr = cut / Math.tan(turn / 2);
    const p0 = { x: v.x - u1.x * cut, z: v.z - u1.z * cut };
    const p3 = { x: v.x + u2.x * cut, z: v.z + u2.z * cut };
    line(from, p0);
    // A cubic that follows the circular arc closely.
    const k = (4 / 3) * Math.tan(turn / 4) * rr;
    const p1 = { x: p0.x + u1.x * k, z: p0.z + u1.z * k };
    const p2 = { x: p3.x - u2.x * k, z: p3.z - u2.z * k };
    const n = Math.max(4, Math.ceil((rr * turn) / 2));
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      const w = 1 - t;
      out.push({
        x: w * w * w * p0.x + 3 * w * w * t * p1.x + 3 * w * t * t * p2.x + t * t * t * p3.x,
        z: w * w * w * p0.z + 3 * w * w * t * p1.z + 3 * w * t * t * p2.z + t * t * t * p3.z,
      });
    }
    from = p3;
  }
  line(from, pts[pts.length - 1]!);
  return out;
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
  const fx: number[] = [];
  const fz: number[] = [];
  const fs: number[] = [0];
  const zz = spec.zigzag;
  let bends: { x: number; z: number }[] | undefined;
  if (zz) {
    // Straight in, a zigzag of traverses across the slope, straight out: corners rounded.
    const along = (f: number, side: number) => ({ x: a.x + dx * f - uz * side, z: a.z + dz * f + ux * side });
    const way = [along(0, 0), along(zz.from, 0)];
    for (let k = 1; k <= zz.turns; k++) way.push(along(zz.from + ((zz.to - zz.from) * k) / (zz.turns + 1), (k % 2 ? 1 : -1) * (zz.width / 2)));
    bends = way.slice(2);
    way.push(along(zz.to, 0), along(1, 0));
    // The straights in and out wander like other roads (the wiggle fades out before the zigzag).
    const fade = (t: number) => {
      const e = (v: number) => Math.max(0, Math.min(1, v / 0.05));
      return t < zz.from ? e(zz.from - 0.02 - t) : t > zz.to ? e(t - zz.to - 0.02) : 0;
    };
    for (const p of filleted(way, HAIRPIN_R)) {
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.z - a.z) * uz) / len0));
      const side = fade(t) * waves.reduce((s, w) => s + w.amp * Math.sin(Math.round(w.k) * Math.PI * t), 0);
      const x = p.x - uz * side;
      const z = p.z + ux * side;
      if (fx.length) fs.push(fs[fs.length - 1]! + Math.hypot(x - fx[fx.length - 1]!, z - fz[fz.length - 1]!));
      fx.push(x);
      fz.push(z);
    }
  } else {
    const fineN = Math.max(400, Math.ceil(len0 / 2));
    for (let i = 0; i <= fineN; i++) {
      const t = i / fineN;
      // sin(kπt) is zero at both ends, so the road still starts and ends on its nodes.
      const side = waves.reduce((s, w) => s + w.amp * Math.sin(Math.round(w.k) * Math.PI * t), 0);
      fx.push(a.x + dx * t - uz * side);
      fz.push(a.z + dz * t + ux * side);
      if (i) fs.push(fs[i - 1]! + Math.hypot(fx[i]! - fx[i - 1]!, fz[i]! - fz[i - 1]!));
    }
  }
  const fine = fx.length - 1;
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
  return { id: spec.id, name: spec.name, from: a.id, to: b.id, pts, lengthM: L, ...(bends ? { hairpins: bends } : {}) };
}

// ------------------------------------------------------------------ ring roads

/** Added to a road's id for the piece of it inside a ring road. */
const INNER = '-end';
/** The piece of a road inside a ring road, if one cuts it. */
export const innerRoad = (world: World, road: string): Road | null => world.roads.find((r) => r.id === road + INNER) ?? null;

/**
 * A ring road round a place, `points` road points (about 10 m each) out along every road into it.
 * Each of those roads is cut in two at its gate, exactly on one of its own points, so anything
 * ridden along both pieces is the same road and the same distance as before: the outer piece
 * keeps the road's id, the inner one gets its id + INNER. Returns what to swap in, and the legs
 * to use in place of one along an uncut road.
 */
function addRing(world: { nodes: WorldNode[]; roads: Road[] }, place: string, points: number, gates: Record<string, string>): { nodes: WorldNode[]; roads: Road[]; expand: (l: Leg) => Leg[] } {
  const hub = world.nodes.find((n) => n.id === place)!;
  const newNodes: WorldNode[] = [];
  const inner: Road[] = [];
  const roads = world.roads.map((r): Road => {
    const name = gates[r.id];
    if (!name) return r;
    const out = r.from === place;
    const k = out ? points : r.pts.length - 1 - points;
    const gate: WorldNode = { id: `${r.id}-gate`, ...r.pts[k]!, name, gateTo: place };
    newNodes.push(gate);
    const [a, b] = [r.pts.slice(0, k + 1), r.pts.slice(k)];
    const near = out ? a : b;
    let nearM = 0;
    for (let i = 1; i < near.length; i++) nearM += Math.hypot(near[i]!.x - near[i - 1]!.x, near[i]!.z - near[i - 1]!.z);
    inner.push({ id: r.id + INNER, name: r.name, from: out ? place : gate.id, to: out ? gate.id : place, pts: near, lengthM: nearM });
    return { ...r, from: out ? gate.id : r.from, to: out ? r.to : gate.id, pts: out ? b : a, lengthM: r.lengthM - nearM };
  });
  // Round from gate to gate, clockwise on the map (z is south), as near a circle as the gates are.
  const round = newNodes.map((n) => ({ n, a: Math.atan2(n.z - hub.z, n.x - hub.x), r: Math.hypot(n.x - hub.x, n.z - hub.z) })).sort((p, q) => p.a - q.a);
  const ring = round.map((g, i): Road => {
    const h = round[(i + 1) % round.length]!;
    const sweep = (h.a - g.a + Math.PI * 2) % (Math.PI * 2);
    const n = Math.max(2, Math.round((sweep * (g.r + h.r)) / 2 / SPACING));
    const pts = Array.from({ length: n + 1 }, (_, k): RoadPoint => {
      const t = k / n;
      const r = g.r + (h.r - g.r) * t;
      // Heights ease from one gate to the next, so the ring meets each road level.
      return { x: hub.x + Math.cos(g.a + sweep * t) * r, z: hub.z + Math.sin(g.a + sweep * t) * r, ele: g.n.ele + (h.n.ele - g.n.ele) * t * t * (3 - 2 * t) };
    });
    pts[0] = { x: g.n.x, z: g.n.z, ele: g.n.ele };
    pts[n] = { x: h.n.x, z: h.n.z, ele: h.n.ele };
    let lengthM = 0;
    for (let k = 1; k <= n; k++) lengthM += Math.hypot(pts[k]!.x - pts[k - 1]!.x, pts[k]!.z - pts[k - 1]!.z);
    return { id: `${place}-ring-${i + 1}`, name: 'Ring road', from: g.n.id, to: h.n.id, pts, lengthM, ringOf: place };
  });
  const expand = (l: Leg): Leg[] => {
    const i = inner.find((r) => r.id === l.road + INNER);
    if (!i) return [l];
    const near = { road: i.id, reverse: l.reverse };
    const innerFirst = (i.from === place) !== l.reverse;
    return innerFirst ? [near, l] : [l, near];
  };
  return { nodes: [...world.nodes, ...newNodes], roads: [...roads, ...inner, ...ring], expand };
}

/**
 * Where a leg is heading, looking past a ring road's gate to the far end of the road
 * (a lane goes to the village, not to its gate), and how much further that is.
 */
export function legToward(world: World, leg: Leg): { node: WorldNode; beyondM: number } {
  const node = world.nodes.find((n) => n.id === legEnds(world, leg).to)!;
  const road = roadById(world, leg.road);
  if (!node.gateTo || road.ringOf) return { node, beyondM: 0 };
  const on = exits(world, node.id).find((l) => l.road !== leg.road && roadById(world, l.road).name === road.name);
  if (!on) return { node, beyondM: 0 };
  return { node: world.nodes.find((n) => n.id === legEnds(world, on).to)!, beyondM: roadById(world, on.road).lengthM };
}

/** The courses that set off along a leg: out of the place they start at, or out through a gate of its ring road. */
export function coursesAlong(world: World, leg: Leg): Course[] {
  const same = (a?: Leg) => a?.road === leg.road && a.reverse === leg.reverse;
  const gate = world.nodes.find((n) => n.id === legEnds(world, leg).from)?.gateTo;
  return world.courses.filter((c) => same(c.legs[0]) || (gate && legEnds(world, c.legs[0]!).from === gate && same(c.legs[1])));
}

// ------------------------------------------------------------ shop lanes

/** How long a shop's lane is (m). */
export const SHOP_LANE_M = 80;

/**
 * A bike shop's lane: straight out of a junction into the widest gap between its roads (or
 * `heading`, radians), flat, ending in a node of its own. It's a way to pick at the junction like
 * any other, so the shop can't be ridden past by mistake.
 */
function shopLane(nodes: WorldNode[], roads: Road[], spec: { id: string; name: string; at: string; heading?: number }): { node: WorldNode; road: Road } {
  const hub = nodes.find((n) => n.id === spec.at)!;
  let heading = spec.heading;
  if (heading == null) {
    // Each road's heading out of the hub, over its first ~40 m.
    const out = roads
      .flatMap((r) => (r.from === hub.id ? [r.pts] : r.to === hub.id ? [[...r.pts].reverse()] : []))
      .map((p) => Math.atan2(p[Math.min(4, p.length - 1)]!.z - hub.z, p[Math.min(4, p.length - 1)]!.x - hub.x))
      .sort((a, b) => a - b);
    let best = { gap: -1, mid: 0 };
    out.forEach((a, i) => {
      const b = i + 1 < out.length ? out[i + 1]! : out[0]! + Math.PI * 2;
      if (b - a > best.gap) best = { gap: b - a, mid: (a + b) / 2 };
    });
    heading = best.mid;
  }
  const n = Math.round(SHOP_LANE_M / SPACING);
  const pts: RoadPoint[] = Array.from({ length: n + 1 }, (_, i) => ({
    x: hub.x + Math.cos(heading!) * (i * SPACING),
    z: hub.z + Math.sin(heading!) * (i * SPACING),
    ele: hub.ele,
  }));
  const node: WorldNode = { id: spec.id, ...pts[n]!, name: spec.name };
  return { node, road: { id: `${spec.id}-lane`, name: spec.name, from: hub.id, to: node.id, pts, lengthM: n * SPACING, shop: spec.id } };
}

// --------------------------------------------------------- the Wattska Valley

/**
 * A wheel, about 10 km across: the village in the middle, a ring of roads round the valley
 * (river, coast, foothills and a high pass), and four spokes back to the
 * village. Every course starts and finishes under the village arch.
 */
function wattskaValley(): World {
  const nodes: WorldNode[] = [
    { id: 'village', x: 0, z: 0, ele: 40, name: 'Village' },
    { id: 'mill', x: 3000, z: 800, ele: 28, name: 'Mill bridge' },
    { id: 'harbour', x: 500, z: 3600, ele: 8, name: 'Harbour' },
    { id: 'willows', x: -2800, z: 900, ele: 32, name: 'Willows' },
    { id: 'beeches', x: -1800, z: -1600, ele: 150, name: 'Beeches' },
    { id: 'pass', x: 300, z: -3600, ele: 430, name: 'The pass' },
    { id: 'orchard', x: 2500, z: -1800, ele: 175, name: 'Orchard' },
    { id: 'lookout', x: 2400, z: -4900, ele: 610, name: 'Lookout' },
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
    // Added after the first ten: new roads go on the end, so the earlier ones keep their seeds (and shapes).
    { id: 'hairpins', name: 'The hairpins', from: 'orchard', to: 'lookout', wiggle: 70, bumps: 3, zigzag: { from: 0.42, to: 0.82, turns: 8, width: 400 } },
    { id: 'ridge-road', name: 'Ridge road', from: 'lookout', to: 'pass', wiggle: 90, bumps: 7 },
  ];
  // The map is drawn small above and scaled up: this sets the valley's size (~10 km across).
  const S = 1.4;
  for (const n of nodes) {
    n.x *= S;
    n.z *= S;
  }
  for (const r of specs) {
    r.wiggle *= S;
    if (r.zigzag) r.zigzag.width *= S;
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roads = specs.map((s, i) => buildRoad(s, byId.get(s.from)!, byId.get(s.to)!, 0x9e3779b1 ^ (i * 7919)));
  // A ring road round the village, so any road can be picked (or the last one ridden back) without stopping.
  const ring = addRing({ nodes, roads }, 'village', 25, { 'mill-lane': 'Mill gate', 'willow-lane': 'Willow gate', 'old-drove': 'Beech gate', 'high-street': 'Orchard gate' });
  const leg = (road: string, reverse = false): Leg => ({ road, reverse });
  const uncut: Course[] = [
    { id: 'valley-river', name: 'River and coast', legs: [leg('mill-lane'), leg('estuary-road'), leg('coast-road'), leg('willow-lane')] },
    { id: 'valley-pass', name: 'Over the pass', legs: [leg('old-drove'), leg('west-ramp'), leg('east-ramp'), leg('high-street', true)] },
    { id: 'valley-orchard', name: 'Orchard circuit', legs: [leg('high-street'), leg('orchard-road'), leg('mill-lane', true)] },
    { id: 'valley-beeches', name: 'Beech hill', legs: [leg('old-drove'), leg('beech-hill'), leg('willow-lane')] },
    {
      id: 'valley-hairpins',
      name: 'The hairpins',
      legs: [leg('high-street'), leg('hairpins'), leg('ridge-road'), leg('east-ramp'), leg('high-street', true)],
    },
    {
      id: 'valley-grand',
      name: 'Grand tour',
      legs: [leg('mill-lane'), leg('estuary-road'), leg('coast-road'), leg('beech-hill', true), leg('west-ramp'), leg('east-ramp'), leg('high-street', true)],
    },
  ];
  // Until Dec 2026 every course started and finished in the village centre (`old`). Now each starts at
  // the gate it leaves by and comes back through the centre to it, under new ids so old times and
  // ghosts, which started 250 m further in, aren't set against the new line.
  const old = uncut.map((c) => ({ ...c, legs: c.legs.flatMap(ring.expand) }));
  const oldBothWays = [...old, ...old.map(reversed)];
  const courses = oldBothWays.map(fromTheGate);
  // The bike shops, each down a lane of its own off the junction it's near (see shops.ts).
  for (const s of VALLEY_SHOPS) {
    const lane = shopLane(ring.nodes, ring.roads, s);
    ring.nodes.push(lane.node);
    ring.roads.push(lane.road);
  }
  const round: Course = { id: 'village-ring', name: 'Ring road', legs: ring.roads.filter((r) => r.ringOf === 'village').map((r) => leg(r.id)) };
  // Every course can be ridden the other way round too, as a course of its own (a climb one way is a descent the other).
  return {
    // From when the app was Neutron. Rides, unlocked roads and the place to carry on from are filed under it.
    id: 'neutron-valley',
    name: 'Wattska Valley',
    nodes: ring.nodes,
    roads: ring.roads,
    courses,
    tracks: [round, reversed(round)],
    retired: oldBothWays.map((c, i) => ({ ...c, replacedBy: courses[i]!.id })),
    // One loop from the village.
    startRoads: ['willow-lane', 'beech-hill', 'old-drove'],
    startCourse: 'valley-beeches-2',
    appeal: { 'mill-lane': 0.9, 'estuary-road': 1, 'coast-road': 1.1, 'west-ramp': 1, 'east-ramp': 1, 'high-street': 0.9, 'orchard-road': 1, hairpins: 1.4, 'ridge-road': 1.2 },
    segments: valleySegments(ring.roads),
  };
}

/** Clear of the junctions at each end, where the road bends into the next (m). */
const CLIMB_CLEAR_M = 150;
const SPRINT_M = 400;

/** The valley's timed climbs, each a road the way it goes up, and its sprints, on the flattest, straightest part of a road and both ways. */
function valleySegments(roads: readonly Road[]): Segment[] {
  const lengthOf = (id: string) => roads.find((r) => r.id === id)!.lengthM;
  const climb = (road: string, name: string, reverse = false): Segment => ({ id: `climb-${road}`, name, kind: 'climb', road, reverse, fromM: CLIMB_CLEAR_M, toM: lengthOf(road) - CLIMB_CLEAR_M });
  const sprint = (road: string, name: string, fromM: number): Segment[] => {
    const back = lengthOf(road) - fromM - SPRINT_M;
    return [
      { id: `sprint-${road}`, name, kind: 'sprint', road, reverse: false, fromM, toM: fromM + SPRINT_M },
      { id: `sprint-${road}${REVERSED}`, name: `${name}, reversed`, kind: 'sprint', road, reverse: true, fromM: back, toM: back + SPRINT_M },
    ];
  };
  return [
    climb('hairpins', 'The hairpins'),
    climb('west-ramp', 'The pass from the west'),
    climb('east-ramp', 'The pass from the east', true),
    climb('ridge-road', 'Ridge climb', true),
    climb('orchard-road', 'Orchard climb', true),
    climb('high-street', 'High street climb'),
    climb('beech-hill', 'Beech hill climb', true),
    climb('old-drove', 'Old drove climb'),
    ...sprint('mill-lane', 'Mill lane sprint', 2550),
    ...sprint('estuary-road', 'Estuary sprint', 1150),
    ...sprint('coast-road', 'Coast road sprint', 5250),
    ...sprint('willow-lane', 'Willow lane sprint', 1350),
  ];
}

/** Where Wattska Valley's bike shops are. */
const VALLEY_SHOPS: { id: string; name: string; at: string; heading?: number }[] = [
  { id: 'village-cycles', name: 'Village Cycles', at: 'village' },
  { id: 'harbour-wheels', name: 'Harbour Wheels', at: 'harbour' },
  { id: 'summit-cycles', name: 'Summit Cycles', at: 'pass' },
];

const REVERSED = '-reverse';
/** Added to a course's id when it moved its line out to the village gate (before any REVERSED). */
const FROM_GATE = '-2';

/**
 * A course that started in the village centre, starting instead at the gate it leaves by: its
 * first leg (centre to gate) moves to the end. One that comes back in by the same gate would then
 * ride in to the centre and straight out again, so that spur goes.
 */
function fromTheGate(c: Course): Course {
  const rev = c.id.endsWith(REVERSED);
  const id = (rev ? c.id.slice(0, -REVERSED.length) : c.id) + FROM_GATE + (rev ? REVERSED : '');
  const legs = [...c.legs.slice(1), c.legs[0]!];
  const [a, b] = legs.slice(-2);
  if (a && b && a.road === b.road && a.reverse !== b.reverse) legs.splice(-2);
  return { id, name: c.name, legs };
}

/** A course, track or retired course by id. */
export function findCourse(world: World, id: string): Course | undefined {
  return world.courses.find((c) => c.id === id) ?? world.tracks.find((c) => c.id === id) ?? world.retired?.find((c) => c.id === id);
}

/** A course ridden the other way round: a course of its own. */
export const reversed = (c: Course): Course => ({
  id: c.id + REVERSED,
  name: `${c.name}, reversed`,
  legs: [...c.legs].reverse().map((l) => ({ road: l.road, reverse: !l.reverse })),
});

// ------------------------------------------------------------ the worlds there are

let worlds: World[] | null = null;
/** Every world, the home one first. Ids of roads and courses are never shared between them. */
export function allWorlds(): readonly World[] {
  return (worlds ??= [wattskaValley()]);
}

/** Where a new rider starts, and what to fall back on when nothing says which world. */
export const homeWorld = (): World => allWorlds()[0]!;

/** A world by id; null for one this version doesn't know, or a route that isn't in a world. */
export const worldById = (id: string | null | undefined): World | null => allWorlds().find((w) => w.id === id) ?? null;

/** Add a world after the ones there are. Returns a function that takes it out again (for tests). */
export function addWorld(world: World): () => void {
  const list = allWorlds() as World[];
  const ids = (w: World) => [w.id, ...w.roads.map((x) => x.id), ...[...w.courses, ...w.tracks, ...(w.retired ?? [])].map((c) => c.id), ...(w.segments ?? []).map((s) => s.id)];
  const taken = new Set(list.flatMap(ids));
  const clash = ids(world).find((id) => taken.has(id));
  if (clash) throw new Error(`${world.name}: the id ${clash} is taken`);
  list.push(world);
  return () => void list.splice(list.indexOf(world), 1);
}

const FREE_PREFIX = 'free-';
/** The route id free rides in a world are filed under. */
export const freeRideId = (world: World) => `${FREE_PREFIX}${world.id}`;
export const isFreeRide = (routeId: string) => allWorlds().some((w) => routeId === freeRideId(w));

/** The world a course now offered, or a free ride, is in. Null for the rider's own routes. */
export const worldOfRoute = (routeId: string): World | null =>
  allWorlds().find((w) => routeId === freeRideId(w) || w.courses.some((c) => c.id === routeId)) ?? null;

/** The world a road is in. */
export const worldOfRoad = (road: string): World | null => allWorlds().find((w) => w.roads.some((r) => r.id === road)) ?? null;

const isCourse = (id: string) => allWorlds().some((w) => w.courses.some((c) => c.id === id));

/** Is this the id of a course ridden the other way round? */
export const isReversed = (routeId: string) => routeId.endsWith(REVERSED) && isCourse(routeId);

/** The same course in the direction asked for. Null for routes that only go one way. */
export function courseDirection(routeId: string, reverse: boolean): string | null {
  const base = isReversed(routeId) ? routeId.slice(0, -REVERSED.length) : routeId;
  if (!isCourse(base)) return null;
  return reverse ? base + REVERSED : base;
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

/** Length of a leg's whole road (metres). */
export function legLength(world: World, leg: Leg): number {
  const p = legPoints(world, leg);
  let s = 0;
  for (let i = 1; i < p.length; i++) s += Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.z - p[i - 1]!.z);
  return s;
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

/** Radius of the curve a rider follows through a junction turn (metres). */
export const CORNER_R = 18;
/** Longest stretch of road a corner may take up on each side of a junction (metres). */
const CORNER_MAX_M = 80;

/** A rounded corner at a junction: a cubic curve from `p0` on the road in to `p3` on the road out. */
interface Corner {
  p0: RoadPoint;
  p1: { x: number; z: number };
  p2: { x: number; z: number };
  p3: RoadPoint;
  /** Road used up on each side (metres from the junction). */
  cut: number;
}

/** A leg as positions by distance along it. */
interface LegLine {
  pts: RoadPoint[];
  s: number[];
  lengthM: number;
}

function legLine(world: World, leg: Leg): LegLine {
  const pts = legPoints(world, leg);
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
  return { pts, s, lengthM: s[s.length - 1]! };
}

function pointAt(l: LegLine, d: number): RoadPoint {
  const { pts, s } = l;
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid]! <= d) lo = mid;
    else hi = mid;
  }
  const f = Math.max(0, Math.min(1, (d - s[lo]!) / Math.max(1e-9, s[hi]! - s[lo]!)));
  const a = pts[lo]!;
  const b = pts[hi]!;
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, ele: a.ele + (b.ele - a.ele) * f };
}

function unit(a: { x: number; z: number }, b: { x: number; z: number }): { x: number; z: number } {
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
}

/**
 * The corner from one leg into the next: a fillet of radius CORNER_R (smaller only if the
 * roads are too short), drawn as a cubic curve that follows a circular arc closely. Null when
 * the way on is (nearly) straight.
 */
function cornerOf(inn: LegLine, out: LegLine): Corner | null {
  const n = inn.pts[inn.pts.length - 1]!;
  const u1 = unit(pointAt(inn, Math.max(0, inn.lengthM - 25)), n);
  const u2 = unit(n, pointAt(out, Math.min(out.lengthM, 25)));
  const turn = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.z * u2.z)));
  if (turn < 0.05) return null;
  const cut = Math.min(CORNER_R * Math.tan(turn / 2), CORNER_MAX_M, inn.lengthM / 3, out.lengthM / 3);
  const r = cut / Math.tan(turn / 2);
  const p0 = pointAt(inn, inn.lengthM - cut);
  const p3 = pointAt(out, cut);
  // Tangents where the curve meets the roads, and the handle length that makes a cubic follow an arc.
  const t0 = unit(pointAt(inn, Math.max(0, inn.lengthM - cut - 10)), p0);
  const t3 = unit(p3, pointAt(out, Math.min(out.lengthM, cut + 10)));
  const k = (4 / 3) * Math.tan(turn / 4) * r;
  return { p0, p1: { x: p0.x + t0.x * k, z: p0.z + t0.z * k }, p2: { x: p3.x - t3.x * k, z: p3.z - t3.z * k }, p3, cut };
}

function onCorner(c: Corner, t: number): { x: number; z: number } {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return { x: a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x, z: a * c.p0.z + b * c.p1.z + d * c.p2.z + e * c.p3.z };
}

const CORNER_STEPS = 24;

/** One way through a junction, for drawing: the curve from one road onto another. */
export interface JunctionCurve {
  node: string;
  /** The two roads it joins, each leaving the node. */
  ways: [Leg, Leg];
  /** How far back along each road the curve starts (m from the node). */
  cut: number;
  /** How sharply it turns (radians, 0 = straight on). */
  turn: number;
  pts: RoadPoint[];
}

/**
 * Every way through every junction as a curved line, for drawing: one per pair of roads
 * meeting there, so turns look like real junctions with rounded corners.
 */
export function junctionCurves(world: World): JunctionCurve[] {
  const out: JunctionCurve[] = [];
  for (const n of world.nodes) {
    const ways = exits(world, n.id);
    for (let i = 0; i < ways.length; i++) {
      for (let j = i + 1; j < ways.length; j++) {
        const inn = legLine(world, { road: ways[i]!.road, reverse: !ways[i]!.reverse });
        const o = legLine(world, ways[j]!);
        const c = cornerOf(inn, o);
        if (!c) continue;
        const pts: RoadPoint[] = [];
        for (let q = 0; q <= CORNER_STEPS; q++) {
          const t = q / CORNER_STEPS;
          // Heights as the ride road has them: along the road in, then along the road out.
          const ele = t < 0.5 ? pointAt(inn, inn.lengthM - c.cut + 2 * t * c.cut).ele : pointAt(o, (2 * t - 1) * c.cut).ele;
          pts.push({ ...onCorner(c, t), ele });
        }
        const u1 = unit(c.p0, c.p1);
        const u2 = unit(c.p2, c.p3);
        const turn = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.z * u2.z)));
        out.push({ node: n.id, ways: [ways[i]!, ways[j]!], cut: c.cut, turn, pts });
      }
    }
  }
  return out;
}

/** Through a junction the rider is drawn at no less than this share of the speed they're riding. */
const TURN_RATE = 0.9;
/** The plan never turns the rider back closer to the end of a road than this (m), bar a shop's lane. */
const SETTLED_BY_M = 45;

/**
 * A corner as it's ridden. Going round it is shorter than the road to the junction and out again, which
 * is what the ride counts: 7 m at most junctions, 130 m where two roads nearly double back. Drawn over the
 * corner alone, the rider would brake hard and then shoot off. So they go round at close to their own
 * speed, come out ahead of their place on the road, and give that back bit by bit along it.
 * Nothing moves before the corner, so the way on can still be changed until they reach it.
 */
interface Turn extends Corner {
  /** Length of the curve (m), and how far round each step of it is. */
  arcM: number;
  round: number[];
  /** Metres along the road out where the rider is back in their place. */
  doneM: number;
  /** Metres drawn for each metre ridden, from the start of the curve to there. */
  rate: number;
}

const turnsOf = new WeakMap<World, Map<string, Turn | null>>();

/** The corner from one leg onto the next, or null if it's (nearly) straight on. */
function turnOnto(world: World, from: Leg, to: Leg): Turn | null {
  let known = turnsOf.get(world);
  if (!known) turnsOf.set(world, (known = new Map()));
  const key = `${from.road}:${from.reverse}>${to.road}:${to.reverse}`;
  const had = known.get(key);
  if (had !== undefined) return had;
  const c = cornerOf(legLine(world, from), legLine(world, to));
  if (!c) {
    known.set(key, null);
    return null;
  }
  const round = [0];
  for (let q = 1, a = onCorner(c, 0); q <= CORNER_STEPS; q++) {
    const b = onCorner(c, q / CORNER_STEPS);
    round.push(round[q - 1]! + Math.hypot(b.x - a.x, b.z - a.z));
    a = b;
  }
  const arcM = round[CORNER_STEPS]!;
  const easy = (c.cut * (1 + TURN_RATE) - arcM) / (1 - TURN_RATE);
  const doneM = Math.max(c.cut, Math.min(easy, settledBy(world, to)));
  const turn: Turn = { ...c, arcM, round, doneM, rate: (arcM + doneM - c.cut) / (c.cut + doneM) };
  known.set(key, turn);
  return turn;
}

/** How far before the end of a leg the longest corner off it begins (m): from there the way on is settled. */
export function longestCut(world: World, leg: Leg, onto: readonly Leg[] = exits(world, legEnds(world, leg).to)): number {
  let cut = 0;
  for (const o of onto) if (o.road !== leg.road) cut = Math.max(cut, cornerOf(legLine(world, leg), legLine(world, o))?.cut ?? 0);
  return cut;
}

/** How far along a leg the rider must be back in their place: at a shop's door, or before the next corner whichever way it goes. */
function settledBy(world: World, leg: Leg): number {
  const r = roadById(world, leg.road);
  return r.shop && !leg.reverse ? r.lengthM - SHOP_DOOR_FROM_END_M : r.lengthM - Math.max(SETTLED_BY_M, longestCut(world, leg));
}

/** Where the rider is on a corner: the ride metres from the junction (before it: negative) at its start and end, as drawn. */
export function turnSpan(world: World, from: Leg, to: Leg): { fromM: number; toM: number } | null {
  const t = turnOnto(world, from, to);
  return t && { fromM: -t.cut, toM: -t.cut + t.arcM / t.rate };
}

/** How far ahead of their place the rider is drawn, `alongM` down a leg they turned onto from another (m). */
export function aheadBy(world: World, from: Leg, to: Leg, alongM: number): number {
  const t = turnOnto(world, from, to);
  return t && alongM < t.doneM ? Math.max(0, t.cut + t.rate * (alongM + t.cut) - t.arcM - alongM) : 0;
}

/** Whether a rider drawn `aheadM` ahead of their place, `alongM` down a leg, has room to turn round and get back in it without a rush. */
export const roomToTurn = (world: World, leg: Leg, alongM: number, aheadM: number): boolean => {
  const back = { road: leg.road, reverse: !leg.reverse };
  return aheadM <= 0.35 * (settledBy(world, back) - (roadById(world, leg.road).lengthM - alongM));
};

/**
 * Lay legs end to end as one Route, resampled every 10 m, with ground
 * positions on each point so 3D views draw it where the roads are.
 *
 * Where one leg turns into the next the corner is rounded (radius CORNER_R).
 * Each leg keeps its own length, so distances along the route (junctions, course
 * sections) are the same as without the curves. A point on the route sits where
 * that far along the road would be, except round a corner and a little after it
 * (see Turn). A curve added later (the next leg chosen or planned) changes only the
 * road from there on, not where the rider already is. `ele` is the road's own height
 * at that distance, which the trainer follows; `y` is the ground's where the point is drawn.
 * A loop's start/finish isn't rounded, so it starts under the arch.
 * Legs may be ridden in part (fromM, toM): from where a ride began, or to where it turned round.
 */
export function legsRoute(world: World, legs: Leg[], id: string, name: string, loop: boolean): Route {
  const lines = legs.map((l) => legLine(world, l));
  const n = lines.length;
  // corners[i]: from leg i into leg i + 1.
  const corners = legs.map((l, i) => (i + 1 < n && l.toM == null ? turnOnto(world, l, legs[i + 1]!) : null));
  const starts: number[] = [];
  let total = 0;
  const begins = legs.map((l) => l.fromM ?? 0);
  lines.forEach((l, k) => {
    starts.push(total);
    total += (legs[k]!.toM ?? l.lengthM) - begins[k]!;
  });
  /** How far ahead of their place the rider is drawn as a leg begins (behind: negative), after turning round while still ahead, and the metres it takes to lose it. */
  const lead: { byM: number; overM: number }[] = [];
  type Spot = { x: number; z: number; ele: number };
  /** Round a corner and on along the road out, s ride metres past the junction. */
  const onTurn = (c: Turn, k: number, s: number): Spot & { along?: number } => {
    const gone = c.rate * (s + c.cut);
    if (gone >= c.arcM) {
      const along = c.cut + gone - c.arcM;
      return { ...pointAt(lines[k + 1]!, along), along };
    }
    let q = 1;
    while (c.round[q]! < gone) q++;
    const f = (q - 1 + (gone - c.round[q - 1]!) / Math.max(1e-9, c.round[q]! - c.round[q - 1]!)) / CORNER_STEPS;
    // Heights as junctionCurves has them, so the rider is on the road drawn.
    const ele = f < 0.5 ? pointAt(lines[k]!, lines[k]!.lengthM - c.cut + 2 * f * c.cut).ele : pointAt(lines[k + 1]!, (2 * f - 1) * c.cut).ele;
    return { ...onCorner(c, f), ele };
  };
  /** Where the rider is drawn, s metres along leg k's road; `along` is how far down that road it is. */
  const spot = (k: number, s: number): Spot & { along?: number } => {
    const l = lines[k]!;
    const next = corners[k];
    if (next && s > l.lengthM - next.cut) return onTurn(next, k, s - l.lengthM);
    const last = k > 0 ? corners[k - 1] : null;
    if (last && s < last.doneM) return onTurn(last, k - 1, s);
    const { byM, overM } = lead[k]!;
    const along = s + (byM ? byM * Math.max(0, 1 - (s - begins[k]!) / overM) : 0);
    return { ...pointAt(l, along), along };
  };
  legs.forEach((leg, k) => {
    const before = k > 0 ? legs[k - 1]!.toM : null;
    const byM = before == null ? 0 : before - (spot(k - 1, before).along ?? before);
    lead.push({ byM, overM: Math.max(1, Math.min(Math.abs(byM) / (1 - TURN_RATE), settledBy(world, leg) - begins[k]!)) });
  });
  let i = 0;
  const at = (d: number): RoutePoint => {
    while (i < n - 1 && starts[i + 1]! <= d) i++;
    const l = lines[i]!;
    const s = Math.min(legs[i]!.toM ?? l.lengthM, begins[i]! + d - starts[i]!);
    const p = spot(i, s);
    const ele = +pointAt(l, s).ele.toFixed(2);
    const y = +p.ele.toFixed(2);
    return { d, ele, x: p.x, z: p.z, ...(y !== ele ? { y } : {}) };
  };
  // A loop's last point is its first again: leave it off so the route wraps.
  const count = loop ? Math.max(2, Math.round(total / SPACING)) : Math.max(2, Math.floor(total / SPACING) + 1);
  const points: RoutePoint[] = [];
  for (let k = 0; k < count; k++) points.push(at(k * SPACING));
  // Exactly where the rider turned round, which is hardly ever on a 10 m point.
  const turns: RouteTurn[] = [];
  legs.forEach((leg, k) => {
    if (leg.toM == null) return;
    i = k;
    const d = starts[k]! + leg.toM - begins[k]!;
    const before = at(d - 1);
    const p = at(d - 1e-6);
    turns.push({ d, ele: p.ele, ...(p.y != null ? { y: p.y } : {}), x: p.x!, z: p.z!, heading: Math.atan2(p.z! - before.z!, p.x! - before.x!) });
  });
  return {
    id,
    name,
    points,
    spacingM: SPACING,
    lengthM: loop ? count * SPACING : points[count - 1]!.d,
    loop,
    geo: false,
    source: 'synthetic',
    world: world.id,
    ...(turns.length ? { turns } : {}),
  };
}

export function courseRoute(world: World, course: Course): Route {
  const km = Math.round(course.legs.reduce((a, l) => a + roadById(world, l.road).lengthM, 0) / 1000);
  return legsRoute(world, course.legs, course.id, `${world.name}: ${course.name} · ${km} km`, true);
}

/** A world's courses as Routes. */
export const worldCourseRoutes = (world: World): Route[] => world.courses.map((c) => courseRoute(world, c));
