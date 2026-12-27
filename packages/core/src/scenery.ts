/**
 * Scenery of a connected world that 3D views draw: the sea, a river with its
 * bridge, and landmarks at the named places (docs/world.md). Worked out from
 * the roads, so it always fits them: nothing stands on a road, the coast
 * keeps clear of the coast road, and the river only meets a road at its bridge.
 *
 * Coordinates as in world.ts: metres, x east, z south.
 */
import { seededRandom } from './path.ts';
import { worldShops } from './shops.ts';
import { innerRoad, junctionCurves, roadById, type World } from './world.ts';

export interface Water {
  /** Sea surface height (m). */
  seaLevel: number;
  /** The coastline as z (south) per x, sampled every COAST_STEP metres from coastX0: the sea is south of it. */
  coastX0: number;
  coastZ: number[];
  /** The river's centre line from source to mouth, with its surface height. */
  river: { x: number; z: number; level: number }[];
  /** River width (m). */
  riverW: number;
  /** Where the river passes under a road. `grade`: the road's slope along `heading`, which the bridge follows. */
  bridge: { x: number; z: number; heading: number; ele: number; grade: number; road: string } | null;
  /** Small mountain lakes: centre, radius (m) and surface height. */
  tarns: { x: number; z: number; r: number; level: number }[];
}

/** How far (x, z) is inside a tarn's shore (m; negative outside), and that tarn, or null if none is near. */
export function tarnNear(w: Water, x: number, z: number): { inside: number; level: number } | null {
  let best: { inside: number; level: number } | null = null;
  for (const t of w.tarns) {
    const inside = t.r - Math.hypot(x - t.x, z - t.z);
    if (!best || inside > best.inside) best = { inside, level: t.level };
  }
  return best;
}

export type LandmarkKind =
  | 'house'
  | 'church'
  | 'mill'
  | 'barn'
  | 'quay'
  | 'lighthouse'
  | 'boat'
  | 'fruit-tree'
  | 'rock'
  | 'snow'
  | 'cairn'
  | 'willow'
  | 'bike-shop';

export interface Landmark {
  kind: LandmarkKind;
  x: number;
  z: number;
  /** Facing, radians (atan2 convention, like road headings). */
  rot: number;
  /** Size multiplier. */
  scale: number;
  /** 0: always drawn; 1: medium and high quality; 2: high only. */
  detail: 0 | 1 | 2;
  /** House colour index, boat variant… */
  variant: number;
}

/** Kinds of country: what grows there and how it's coloured is up to the 3D view. */
export type AreaKind = 'farm' | 'river' | 'coast' | 'beech' | 'orchard' | 'mountain';

/** A spot in one kind of country. The land in between blends from one to the next. */
export interface Area {
  kind: AreaKind;
  x: number;
  z: number;
}

export interface Scenery {
  water: Water;
  areas: Area[];
  landmarks: Landmark[];
}

export const COAST_STEP = 50;
/** Sea starts this far beyond the southernmost road (m). */
const COAST_MARGIN = 150;

type P = { x: number; z: number };

function allRoadPoints(world: World): (P & { ele: number; road: string; i: number })[] {
  return world.roads.flatMap((r) => r.pts.map((p, i) => ({ ...p, road: r.id, i })));
}

function nodeAt(world: World, id: string): P & { ele: number } {
  const n = world.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`no node ${id}`);
  return n;
}

/**
 * Sea south of the roads along the coast: for each x between the westernmost
 * and easternmost coastal node, the southernmost road there plus a margin;
 * beyond them it carries on level. Smoothed so the shore has no kinks.
 */
function coastline(world: World, west: string, east: string): { x0: number; z: number[] } {
  const pts = allRoadPoints(world);
  const xw = nodeAt(world, west).x;
  const xe = nodeAt(world, east).x;
  const x0 = xw - 12000;
  const x1 = xe + 12000;
  const n = Math.ceil((x1 - x0) / COAST_STEP) + 1;
  const raw: number[] = [];
  for (let k = 0; k < n; k++) {
    const x = Math.min(xe, Math.max(xw, x0 + k * COAST_STEP));
    let south = -Infinity;
    for (const p of pts) if (Math.abs(p.x - x) < 160) south = Math.max(south, p.z);
    raw.push(south + COAST_MARGIN);
  }
  // Smooth, but never closer to the roads than the margin: take the max over a window first.
  const W = 6;
  const wide = raw.map((_, k) => Math.max(...raw.slice(Math.max(0, k - W), k + W + 1)));
  const z = wide.map((_, k) => {
    const s = wide.slice(Math.max(0, k - W), k + W + 1);
    return s.reduce((a, b) => a + b, 0) / s.length;
  });
  return { x0, z: z.map((v, k) => Math.max(v, wide[k]! - 40)) };
}

/** z of the coastline at x. */
export function coastZAt(w: Water, x: number): number {
  const f = (x - w.coastX0) / COAST_STEP;
  const k = Math.max(0, Math.min(w.coastZ.length - 2, Math.floor(f)));
  const t = Math.max(0, Math.min(1, f - k));
  return w.coastZ[k]! + (w.coastZ[k + 1]! - w.coastZ[k]!) * t;
}

/** How far into the sea (x, z) is: positive offshore, negative inland (metres, north–south). */
export function seaDepth(w: Water, x: number, z: number): number {
  return z - coastZAt(w, x);
}

/** Nearest point on the river: distance from its centre line and the surface height there. */
export function riverNear(w: Water, x: number, z: number): { dist: number; level: number } {
  let best = { dist: Infinity, level: w.seaLevel };
  const r = w.river;
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!;
    const b = r[i]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (d < best.dist) best = { dist: d, level: a.level + (b.level - a.level) * t };
  }
  return best;
}

/** A smooth curve through control points (Catmull–Rom), every ~`step` metres. */
function spline(ctrl: P[], step: number): P[] {
  const out: P[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)]!;
    const p1 = ctrl[i]!;
    const p2 = ctrl[i + 1]!;
    const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)]!;
    const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a: number, b: number, cc: number, d: number) =>
        0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
      out.push({ x: c(p0.x, p1.x, p2.x, p3.x), z: c(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  out.push(ctrl[ctrl.length - 1]!);
  return out;
}

function segIntersect(a: P, b: P, c: P, d: P): { t: number; u: number } | null {
  const r = { x: b.x - a.x, z: b.z - a.z };
  const s = { x: d.x - c.x, z: d.z - c.z };
  const den = r.x * s.z - r.z * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.z - (c.z - a.z) * s.x) / den;
  const u = ((c.x - a.x) * r.z - (c.z - a.z) * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

/** Distance from (x, z) to the nearest road point. */
/** Distance to the nearest road: its centre line, or a curve through a junction (whose rounded corners are road too). */
function makeRoadDistance(world: World): (x: number, z: number) => number {
  const pts: P[] = [...allRoadPoints(world), ...junctionCurves(world).flatMap((c) => c.pts)];
  const C = 100;
  const cells = new Map<string, P[]>();
  for (const p of pts) {
    const k = `${Math.floor(p.x / C)},${Math.floor(p.z / C)}`;
    let c = cells.get(k);
    if (!c) cells.set(k, (c = []));
    c.push(p);
  }
  return (x, z) => {
    const cx = Math.floor(x / C);
    const cz = Math.floor(z / C);
    let best = Infinity;
    for (let r = 0; r <= 4 && best > r * C - C; r++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          for (const p of cells.get(`${cx + dx},${cz + dz}`) ?? []) best = Math.min(best, Math.hypot(p.x - x, p.z - z));
        }
    return best;
  };
}

// --------------------------------------------------------------- the valley

/** The sea, river and tarn, and what the landmarks need to know about them. */
function valleyWater(world: World): { water: Water; crossAt: number; roadDist: (x: number, z: number) => number } {
  const roadDist = makeRoadDistance(world);
  const coast = coastline(world, 'willows', 'mill');
  const seaLevel = 0.5;
  const mill = nodeAt(world, 'mill');
  const village = nodeAt(world, 'village');
  const orchard = nodeAt(world, 'orchard');

  // The river: from the hills between the village and the orchard, east under Orchard road
  // above the mill, then down into the head of the estuary.
  const ctrl: P[] = [
    { x: village.x + (orchard.x - village.x) * 0.55, z: village.z + (orchard.z - village.z) * 0.3 },
    { x: mill.x - 520, z: mill.z - 760 },
    { x: mill.x + 160, z: mill.z - 420 },
    { x: mill.x + 380, z: mill.z + 40 },
    { x: mill.x + 460, z: 0 }, // replaced below: the mouth, out in the estuary
  ];
  const mouthX = mill.x + 460;
  ctrl[ctrl.length - 1] = { x: mouthX, z: coastZAt({ coastX0: coast.x0, coastZ: coast.z } as Water, mouthX) + 120 };
  const line = spline(ctrl, 20);

  // Where it crosses a road: the bridge (the first crossing; the course design keeps it to one).
  let bridge: Water['bridge'] = null;
  let crossAt = -1;
  for (const r of world.roads) {
    for (let i = 1; i < line.length && !bridge; i++)
      for (let j = 1; j < r.pts.length; j++) {
        const hit = segIntersect(line[i - 1]!, line[i]!, r.pts[j - 1]!, r.pts[j]!);
        if (!hit) continue;
        const a = r.pts[j - 1]!;
        const b = r.pts[j]!;
        bridge = {
          x: a.x + (b.x - a.x) * hit.u,
          z: a.z + (b.z - a.z) * hit.u,
          heading: Math.atan2(b.z - a.z, b.x - a.x),
          ele: a.ele + (b.ele - a.ele) * hit.u,
          grade: (b.ele - a.ele) / Math.hypot(b.x - a.x, b.z - a.z),
          road: r.id,
        };
        crossAt = i;
        break;
      }
  }
  // Surface height: falls from the source to the bridge (well under the deck), then to the sea.
  const below = bridge ? bridge.ele - 4.5 : 20;
  const lenTo = (k: number) => {
    let s = 0;
    for (let i = 1; i <= k; i++) s += Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z);
    return s;
  };
  const total = lenTo(line.length - 1);
  const atBridge = crossAt > 0 ? lenTo(crossAt) : total / 2;
  const river = line.map((p, k) => {
    const s = lenTo(k);
    const level = s <= atBridge ? below + 14 * (1 - s / atBridge) : below + (seaLevel - below) * Math.min(1, (s - atBridge) / Math.max(1, total - atBridge - 150));
    return { ...p, level };
  });
  const water: Water = { seaLevel, coastX0: coast.x0, coastZ: coast.z, river, riverW: 18, bridge, tarns: [] };
  // A tarn on the plateau by the Lookout: the nearest spot round it with room clear of the roads.
  const lookout = world.nodes.find((n) => n.id === 'lookout');
  if (lookout) {
    const r = 95;
    let spot: P | null = null;
    for (let d = 200; d <= 700 && !spot; d += 25)
      for (let k = 0; k < 36 && !spot; k++) {
        const a = (k / 36) * Math.PI * 2;
        const x = lookout.x + Math.cos(a) * d;
        const z = lookout.z + Math.sin(a) * d;
        if (roadDist(x, z) > r + 90) spot = { x, z };
      }
    if (spot) water.tarns.push({ ...spot, r, level: lookout.ele - 6 });
  }
  return { water, crossAt, roadDist };
}

/** The country each road runs through, from its start: a kind, and how far along the road it lasts (0 to 1). */
const VALLEY_COUNTRY: Record<string, [AreaKind, number][]> = {
  'mill-lane': [['farm', 0.45], ['river', 1]],
  'estuary-road': [['river', 0.5], ['coast', 1]],
  'coast-road': [['coast', 0.85], ['river', 1]],
  'willow-lane': [['river', 0.5], ['farm', 1]],
  'old-drove': [['farm', 0.35], ['beech', 1]],
  'west-ramp': [['beech', 0.4], ['mountain', 1]],
  'east-ramp': [['mountain', 0.65], ['orchard', 1]],
  'high-street': [['farm', 0.4], ['orchard', 1]],
  'orchard-road': [['orchard', 0.65], ['river', 1]],
  'beech-hill': [['beech', 0.7], ['river', 1]],
  hairpins: [['orchard', 0.2], ['mountain', 1]],
  'ridge-road': [['mountain', 1]],
};
const AREA_EVERY_M = 200;

function valleyAreas(world: World): Area[] {
  return world.roads.flatMap((r) => {
    const country = VALLEY_COUNTRY[r.id];
    if (!country) return []; // the ring road and the shops' lanes, which are in their neighbours' country
    const out: Area[] = [];
    let s = 0;
    let next = 0;
    const len = r.pts.reduce((a, p, i) => (i ? a + Math.hypot(p.x - r.pts[i - 1]!.x, p.z - r.pts[i - 1]!.z) : 0), 0);
    r.pts.forEach((p, i) => {
      if (i) s += Math.hypot(p.x - r.pts[i - 1]!.x, p.z - r.pts[i - 1]!.z);
      if (s < next) return;
      next += AREA_EVERY_M;
      out.push({ kind: (country.find(([, to]) => s / len <= to) ?? country.at(-1)!)[0], x: p.x, z: p.z });
    });
    return out;
  });
}

function valleyScenery(world: World): Scenery {
  const { water, crossAt, roadDist } = waterOf(world);
  const { river, bridge } = water;
  const village = nodeAt(world, 'village');
  const orchard = nodeAt(world, 'orchard');
  const lookout = world.nodes.find((n) => n.id === 'lookout');

  // ------------------------------------------------------------ landmarks
  const out: Landmark[] = [];
  const rnd = seededRandom(0x1a2d);
  const clear = (x: number, z: number, m: number) =>
    roadDist(x, z) > m &&
    seaDepth(water, x, z) < -25 &&
    riverNear(water, x, z).dist > water.riverW / 2 + 14 &&
    (tarnNear(water, x, z)?.inside ?? -Infinity) < -6;
  const add = (l: Omit<Landmark, 'variant'> & { variant?: number }) => out.push({ variant: 0, ...l });

  // Village: houses along the first stretch of every road out, facing the road, and a church.
  for (const r of world.roads) {
    const near = innerRoad(world, r.id);
    if (!near) continue;
    {
      // Out from the village, on past the ring road.
      const pts = near.from === 'village' ? [...near.pts, ...r.pts.slice(1)] : [...r.pts.slice(0, -1), ...near.pts].reverse();
      for (let i = 3; i < Math.min(pts.length - 1, 46); i += 2) {
        const p = pts[i]!;
        const q = pts[i + 1]!;
        const h = Math.atan2(q.z - p.z, q.x - p.x);
        for (const side of [-1, 1]) {
          if (rnd() < 0.3) continue;
          const off = 15 + rnd() * 6;
          const x = p.x - Math.sin(h) * off * side;
          const z = p.z + Math.cos(h) * off * side;
          if (!clear(x, z, 11)) continue;
          if (out.some((o) => Math.hypot(o.x - x, o.z - z) < 13)) continue;
          add({ kind: 'house', x, z, rot: h + (side > 0 ? Math.PI : 0), scale: 0.9 + rnd() * 0.4, detail: i > 30 ? 1 : 0, variant: Math.floor(rnd() * 4) });
        }
      }
    }
  }
  {
    // The church stands back from the junction, in the widest gap between roads.
    let best = { x: village.x + 50, z: village.z + 50, d: -1 };
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const x = village.x + Math.cos(a) * 55;
      const z = village.z + Math.sin(a) * 55;
      const d = roadDist(x, z);
      if (d > best.d && !out.some((o) => Math.hypot(o.x - x, o.z - z) < 18)) best = { x, z, d };
    }
    add({ kind: 'church', x: best.x, z: best.z, rot: Math.atan2(village.z - best.z, village.x - best.x), scale: 1, detail: 0 });
  }

  // Mill: by the river, a little upstream of the bridge, on the bank away from the road.
  if (bridge) {
    for (const back of [6, 9, 12, 4]) {
      const p = river[Math.max(0, crossAt - back)]!;
      const q = river[Math.max(1, crossAt - back + 1)]!;
      const h = Math.atan2(q.z - p.z, q.x - p.x);
      let placed = false;
      for (const side of [1, -1]) {
        // On the bank, its wheel (on the river side) over the water's edge.
        const off = 14.5;
        const x = p.x - Math.sin(h) * off * side;
        const z = p.z + Math.cos(h) * off * side;
        if (roadDist(x, z) > 18) {
          add({ kind: 'mill', x, z, rot: h, scale: 1, detail: 0, variant: side });
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
  }

  // Harbour: a quay out from the shore below the node, a lighthouse at its end, boats around it.
  {
    const hb = nodeAt(world, 'harbour');
    const shore = coastZAt(water, hb.x);
    add({ kind: 'quay', x: hb.x, z: shore + 10, rot: Math.PI / 2, scale: 1, detail: 0 });
    add({ kind: 'lighthouse', x: hb.x + 6, z: shore + 112, rot: 0, scale: 1, detail: 0 });
    for (let k = 0; k < 9; k++) {
      const x = hb.x + (rnd() - 0.5) * 220;
      const z = shore + 40 + rnd() * 160;
      if (Math.abs(x - hb.x) < 14) continue;
      add({ kind: 'boat', x, z, rot: rnd() * Math.PI * 2, scale: 0.8 + rnd() * 0.6, detail: k < 4 ? 0 : 1, variant: Math.floor(rnd() * 3) });
    }
    for (let k = 0; k < 14; k++) {
      const a = rnd() * Math.PI * 2;
      const r = 30 + rnd() * 90;
      const x = hb.x + Math.cos(a) * r;
      const z = hb.z + Math.sin(a) * r - 30;
      if (!clear(x, z, 12) || out.some((o) => Math.hypot(o.x - x, o.z - z) < 13)) continue;
      add({ kind: 'house', x, z, rot: Math.atan2(hb.z - z, hb.x - x), scale: 0.8 + rnd() * 0.3, detail: k < 7 ? 0 : 1, variant: Math.floor(rnd() * 4) });
    }
  }

  // Orchard: rows of fruit trees on the slopes round the node, and a barn.
  {
    const rot = 0.35;
    const ux = Math.cos(rot);
    const uz = Math.sin(rot);
    let barn = false;
    for (let a = -24; a <= 24; a++)
      for (let b = -16; b <= 16; b++) {
        const x = orchard.x + ux * a * 9 - uz * b * 11;
        const z = orchard.z + uz * a * 9 + ux * b * 11;
        const d = roadDist(x, z);
        if (d < 10) continue;
        if (!barn && d > 30 && d < 45 && Math.hypot(x - orchard.x, z - orchard.z) < 120) {
          add({ kind: 'barn', x, z, rot, scale: 1, detail: 0 });
          barn = true;
          continue;
        }
        if (out.some((o) => o.kind === 'barn' && Math.hypot(o.x - x, o.z - z) < 16)) continue;
        const far = Math.hypot(x - orchard.x, z - orchard.z);
        if (far > 230 + rnd() * 40) continue;
        add({ kind: 'fruit-tree', x: x + (rnd() - 0.5) * 1.5, z: z + (rnd() - 0.5) * 1.5, rot: rnd() * 6.28, scale: 0.85 + rnd() * 0.3, detail: far < 120 ? 0 : far < 180 ? 1 : 2, variant: Math.floor(rnd() * 3) });
      }
  }

  // The pass: rocks and snow patches on the tops either side, and a cairn by the summit.
  {
    const ps = nodeAt(world, 'pass');
    for (let k = 0; k < 150; k++) {
      const a = rnd() * Math.PI * 2;
      const r = 20 + Math.pow(rnd(), 0.7) * 560;
      const x = ps.x + Math.cos(a) * r;
      const z = ps.z + Math.sin(a) * r;
      const snow = k % 4 === 0 && r > 120;
      if (roadDist(x, z) < (snow ? 30 : k % 3 ? 9 : 22)) continue;
      // Boulders in clusters: a big one with smaller ones round it.
      const big = 1 + rnd() * 3.5;
      add({ kind: snow ? 'snow' : 'rock', x, z, rot: rnd() * 6.28, scale: snow ? 10 + rnd() * 24 : big, detail: k < 60 ? 0 : k < 110 ? 1 : 2 });
      if (!snow && big > 2.5)
        for (let j = 0; j < 3; j++) {
          const bx = x + (rnd() - 0.5) * big * 4;
          const bz = z + (rnd() - 0.5) * big * 4;
          if (roadDist(bx, bz) > 9) add({ kind: 'rock', x: bx, z: bz, rot: rnd() * 6.28, scale: 0.5 + rnd() * 1.2, detail: 1 });
        }
    }
    for (const r of [14, 18, 22]) {
      const x = ps.x + r;
      const z = ps.z + 8;
      if (roadDist(x, z) > 8) {
        add({ kind: 'cairn', x, z, rot: 0, scale: 1, detail: 0 });
        break;
      }
    }
  }

  // Willows: willow trees along the lane and the river side.
  {
    const wl = roadById(world, 'willow-lane').pts;
    for (let i = 4; i < wl.length - 4; i += 3) {
      if (rnd() < 0.45) continue;
      const p = wl[i]!;
      const q = wl[i + 1]!;
      const h = Math.atan2(q.z - p.z, q.x - p.x);
      const side = rnd() < 0.5 ? -1 : 1;
      const off = 10 + rnd() * 20;
      const x = p.x - Math.sin(h) * off * side;
      const z = p.z + Math.cos(h) * off * side;
      if (!clear(x, z, 8)) continue;
      add({ kind: 'willow', x, z, rot: rnd() * 6.28, scale: 0.8 + rnd() * 0.5, detail: i % 2 ? 1 : 0 });
    }
  }

  // The Lookout: a cairn by the top, boulders and outcrops over the moor, round the tarn's shore.
  if (lookout) {
    for (const r of [12, 16, 20]) {
      const x = lookout.x - r;
      const z = lookout.z - 10;
      if (clear(x, z, 8)) {
        add({ kind: 'cairn', x, z, rot: 0, scale: 1.2, detail: 0 });
        break;
      }
    }
    for (let k = 0; k < 140; k++) {
      const a = rnd() * Math.PI * 2;
      const t = water.tarns[0];
      // Half round the tarn's shore, half scattered over the tops.
      const shore = t && k % 2 === 0;
      const d = shore ? t.r + 8 + rnd() * 30 : 25 + Math.pow(rnd(), 0.6) * 650;
      const x = (shore ? t.x : lookout.x) + Math.cos(a) * d;
      const z = (shore ? t.z : lookout.z) + Math.sin(a) * d;
      const big = 0.8 + rnd() * 3.2;
      if (!clear(x, z, 10)) continue;
      add({ kind: 'rock', x, z, rot: rnd() * 6.28, scale: big, detail: k < 50 ? 0 : k < 100 ? 1 : 2 });
    }
  }

  // The bike shops, last: anything that would have stood in their way makes room.
  const shops = worldShops(world);
  const kept = out.filter((o) => !shops.some((s) => Math.hypot(o.x - s.x, o.z - s.z) < (o.kind === 'house' || o.kind === 'barn' ? 20 : 13)));
  return {
    water,
    areas: valleyAreas(world),
    landmarks: [...kept, ...shops.map((s, i): Landmark => ({ kind: 'bike-shop', x: s.x, z: s.z, rot: s.rot, scale: 1, detail: 0, variant: i }))],
  };
}

/** Worlds with scenery of their own. It's written for the valley's places; another world needs its own builder here. */
const HAS_SCENERY = new Set(['neutron-valley']);

const waters = new Map<string, ReturnType<typeof valleyWater>>();
const waterOf = (world: World) => {
  let w = waters.get(world.id);
  if (!w) waters.set(world.id, (w = valleyWater(world)));
  return w;
};

/** Only the water of a world (much quicker than all its scenery), or null for a world without any. */
export const worldWater = (world: World): Water | null => (HAS_SCENERY.has(world.id) ? waterOf(world).water : null);

const cache = new Map<string, Scenery>();

/** Scenery for a world (built once), or null for a world without any. */
export function worldScenery(world: World): Scenery | null {
  if (!HAS_SCENERY.has(world.id)) return null;
  let s = cache.get(world.id);
  if (!s) cache.set(world.id, (s = valleyScenery(world)));
  return s;
}
