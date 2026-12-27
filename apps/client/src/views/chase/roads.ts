/**
 * Roads in the 3D view: the lines they follow through the world, junction corners and mouths,
 * give-way lines and kerbs, and the meshes drawn from them.
 */
import * as THREE from 'three';
import { Country } from './country.ts';
import { exits, junctionCurves, type Leg, type Route, type RoutePath, type World } from '@neutron/core';
import type { Grain } from './grain.ts';

export const ROAD_W = 6;
/** The road sits this far above the ground under it so the two never fight. */
export const LIFT = 0.25;

/** Road markings: edge lines (left, right in the line's direction), centre dashes, and where they stop short of each end (m). */
export interface Marks {
  edges: [boolean, boolean];
  dashes: boolean;
  /** Metres of [left edge, right edge, dashes] left unmarked at the start and at the end. */
  trimStart: [number, number, number];
  trimEnd: [number, number, number];
}

const FULL_MARKS = (): Marks => ({ edges: [true, true], dashes: true, trimStart: [0, 0, 0], trimEnd: [0, 0, 0] });

/** A road's centre line on the ground with its height: the ride's route, or one road of a world. */
export interface RoadLine {
  x: ArrayLike<number>;
  z: ArrayLike<number>;
  ele: ArrayLike<number>;
  loop: boolean;
  /** Markings; none for a plain strip of asphalt. */
  marks?: Marks;
  /** Grass banks down from the edges (not for curves inside a junction's mouth). */
  banks?: boolean;
  /** Metres of asphalt and banks left off at the start and end (where a bend's curve takes over). */
  trimRoad?: [number, number];
  /** Metres of banks alone left off at each end: inside a crossroads the kerbs have their own. */
  trimBanks?: [number, number];
}

/** The filled corner of a junction: asphalt from the node out to the kerb, which curves from one road onto the next. */
export interface JunctionMouth {
  x: number;
  z: number;
  ele: number;
  kerb: { x: number; z: number; ele: number }[];
}

/** Give-way lines across the lane coming into a junction from a side road. */
export interface GiveWay {
  x: number;
  z: number;
  ele: number;
  /** Heading towards the junction. */
  heading: number;
}

export function routeLine(route: Route, path: RoutePath): RoadLine {
  // Ridden out and back, it's still one road: draw it once.
  const n = route.turnsBackAtM == null ? path.x.length : Math.round(route.turnsBackAtM / route.spacingM) + 1;
  return { x: path.x.slice(0, n), z: path.z.slice(0, n), ele: route.points.slice(0, n).map((p) => p.ele), loop: route.loop && route.turnsBackAtM == null, marks: FULL_MARKS() };
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Heading at point i of a line (from its neighbours). */
function lineHeading(pts: { x: number; z: number }[], i: number): number {
  const a = pts[Math.max(0, i - 1)]!;
  const b = pts[Math.min(pts.length - 1, i + 1)]!;
  return Math.atan2(b.z - a.z, b.x - a.x);
}

/**
 * A world's roads for drawing, with junctions laid out like real ones: the
 * corner between two neighbouring roads is filled to a rounded kerb, the edge
 * lines stop where the kerb starts, side roads end at give-way lines, and a
 * plain bend (two roads) is marked through like any road.
 */
export function worldRoads(world: World): { lines: RoadLine[]; mouths: JunctionMouth[]; giveWays: GiveWay[]; kerbArcs: RoadLine[] } {
  const curves = junctionCurves(world);
  const marks = new Map(world.roads.map((r) => [r.id, FULL_MARKS()]));
  const lines: RoadLine[] = [];
  const mouths: JunctionMouth[] = [];
  const giveWays: GiveWay[] = [];
  const kerbArcs: RoadLine[] = [];
  const roadTrim = new Map(world.roads.map((r) => [r.id, [0, 0] as [number, number]]));
  const bankTrim = new Map(world.roads.map((r) => [r.id, [0, 0] as [number, number]]));
  const line = (pts: { x: number; z: number; ele: number }[], m?: Marks, banks = true): RoadLine => ({
    x: pts.map((p) => p.x),
    z: pts.map((p) => p.z),
    ele: pts.map((p) => p.ele),
    loop: false,
    ...(m ? { marks: m } : {}),
    ...(banks ? {} : { banks: false }),
  });
  /** Trim one end of a road's markings: `side` 0 left, 1 right, 2 the dashes; in the way's outward direction. */
  const trim = (way: Leg, side: 0 | 1 | 2, m: number) => {
    const mk = marks.get(way.road)!;
    // A way leaving from the road's end runs against the road: its left is the road's right.
    const s = side === 2 ? 2 : way.reverse ? 1 - side : side;
    const end = way.reverse ? mk.trimEnd : mk.trimStart;
    end[s] = Math.max(end[s]!, m);
  };
  for (const n of world.nodes) {
    const ways = exits(world, n.id);
    if (ways.length < 2) continue;
    const pts = (w: Leg) => {
      const r = world.roads.find((x) => x.id === w.road)!.pts;
      return w.reverse ? [...r].reverse() : r;
    };
    const out = (w: Leg) => {
      const p = pts(w);
      const q = p[Math.min(p.length - 1, 2)]!;
      return Math.atan2(q.z - n.z, q.x - n.x);
    };
    const here = curves.filter((c) => c.node === n.id);
    const same = (a: Leg, b: Leg) => a.road === b.road && a.reverse === b.reverse;
    // A ring road crosses lanes on a slope, so one road's verges would stick up through the other.
    if (n.gateTo)
      for (const w of ways) {
        const corners = here.filter((c) => c.turn > 0.5 && (same(c.ways[0], w) || same(c.ways[1], w)));
        if (corners.length) bankTrim.get(w.road)![w.reverse ? 1 : 0] = Math.min(...corners.map((c) => c.cut));
      }
    for (const c of here) {
      const a = out(c.ways[0]);
      const b = out(c.ways[1]);
      const sweep = wrap(b - a);
      // Neighbours: no other road leaves between them (on the side the curve cuts across).
      const between = ways.some((w) => {
        if (same(w, c.ways[0]) || same(w, c.ways[1])) return false;
        const d = wrap(out(w) - a);
        return Math.sign(d) === Math.sign(sweep) && Math.abs(d) < Math.abs(sweep);
      });
      // Which side of the curve its kerb is on: away from the node.
      const mid = Math.floor(c.pts.length / 2);
      const h = lineHeading(c.pts, mid);
      const nodeRight = (n.x - c.pts[mid]!.x) * -Math.sin(h) + (n.z - c.pts[mid]!.z) * Math.cos(h) > 0;
      const kerbSide: 0 | 1 = nodeRight ? 0 : 1;
      if (ways.length === 2) {
        // A bend: the curve is the road, marked through; the roads' markings stop where it starts.
        lines.push(line(c.pts, FULL_MARKS()));
        for (const w of c.ways) {
          for (const s of [0, 1, 2] as const) trim(w, s, c.cut);
          // …and so does their asphalt, a little inside the curve so there's no seam.
          roadTrim.get(w.road)![w.reverse ? 1 : 0] = Math.max(0, c.cut - 1);
        }
      } else if (!between) {
        const edges: [boolean, boolean] = [kerbSide === 0, kerbSide === 1];
        lines.push(line(c.pts, { edges, dashes: false, trimStart: [0, 0, 0], trimEnd: [0, 0, 0] }, false));
        // Each road's edge line on the side facing the other stops where the kerb curves away.
        for (const [w, other] of [
          [c.ways[0], b],
          [c.ways[1], a],
        ] as const) {
          const o = out(w);
          const right = wrap(other - o) > 0;
          trim(w, right ? 1 : 0, c.cut);
        }
      } else lines.push(line(c.pts, undefined, false));
      if (ways.length === 2 || !between) {
        const k = kerbSide === 0 ? -1 : 1;
        mouths.push({
          x: n.x,
          z: n.z,
          ele: n.ele,
          kerb: c.pts.map((p, i) => {
            const hh = lineHeading(c.pts, i);
            return { x: p.x - Math.sin(hh) * (ROAD_W / 2) * k, z: p.z + Math.cos(hh) * (ROAD_W / 2) * k, ele: p.ele };
          }),
        });
      }
    }
    // The outside of a junction, where neighbouring roads are more than half a turn apart:
    // their outer edge lines join round the node.
    if (ways.length >= 3) {
      const sorted = ways.map((w) => out(w)).sort((p, q) => p - q);
      for (let i = 0; i < sorted.length; i++) {
        const a1 = sorted[i]!;
        const a2 = i + 1 < sorted.length ? sorted[i + 1]! : sorted[0]! + Math.PI * 2;
        if (a2 - a1 < Math.PI) continue;
        const from = a1 + Math.PI / 2;
        const to = a2 - Math.PI / 2;
        const steps = Math.max(2, Math.ceil((to - from) / 0.25));
        const r = ROAD_W / 2 - 0.3;
        const pts = Array.from({ length: steps + 1 }, (_, k) => {
          const t = from + ((to - from) * k) / steps;
          return { x: n.x + Math.cos(t) * r, z: n.z + Math.sin(t) * r, ele: n.ele };
        });
        kerbArcs.push(line(pts));
      }
    }
    // Side roads (no road straight on from them) give way: their centre line stops at the junction mouth.
    if (ways.length >= 3)
      for (const w of ways) {
        const mine = here.filter((c) => same(c.ways[0], w) || same(c.ways[1], w));
        // Roads that run straight on have priority (dead straight ones have no curve between them);
        // a ring road always gives way to the roads it crosses.
        const straightOn = mine.length < ways.length - 1 || mine.some((c) => c.turn < 0.5);
        if (!mine.length || (straightOn && !world.roads.find((r) => r.id === w.road)!.ringOf)) continue;
        const at = Math.max(...mine.map((c) => c.cut)) + 1;
        trim(w, 2, at);
        const p = pts(w);
        // The point `at` metres out along the road (its points are about 10 m apart).
        let acc = 0;
        for (let i = 1; i < p.length; i++) {
          const seg = Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.z - p[i - 1]!.z);
          if (acc + seg >= at) {
            const f = (at - acc) / seg;
            giveWays.push({
              x: p[i - 1]!.x + (p[i]!.x - p[i - 1]!.x) * f,
              z: p[i - 1]!.z + (p[i]!.z - p[i - 1]!.z) * f,
              ele: p[i - 1]!.ele + (p[i]!.ele - p[i - 1]!.ele) * f,
              heading: Math.atan2(p[i - 1]!.z - p[i]!.z, p[i - 1]!.x - p[i]!.x),
            });
            break;
          }
          acc += seg;
        }
      }
  }
  const roadLines = world.roads.map((r) => {
    const l = line(r.pts, marks.get(r.id));
    const t = roadTrim.get(r.id)!;
    const b = bankTrim.get(r.id)!;
    return { ...l, ...(t[0] || t[1] ? { trimRoad: t } : {}), ...(b[0] || b[1] ? { trimBanks: b } : {}) };
  });
  return { lines: [...roadLines, ...lines], mouths, giveWays, kerbArcs };
}

export function worldLines(world: World): RoadLine[] {
  return worldRoads(world).lines;
}

/** A strip `width` wide along the road, `off` metres to the right of the centre line. */
function roadStrip(l: RoadLine, width: number, off: number, lift: number, every = 1): THREE.BufferGeometry {
  const n = l.x.length;
  const count = l.loop ? n + 1 : n;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < count; k++) {
    const i = k % n;
    const a = l.loop ? (i - 1 + n) % n : Math.max(0, i - 1);
    const b = l.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
    const h = Math.atan2(l.z[b]! - l.z[a]!, l.x[b]! - l.x[a]!);
    const rx = -Math.sin(h);
    const rz = Math.cos(h);
    const y = l.ele[i]! + lift;
    const cx = l.x[i]! + rx * off;
    const cz = l.z[i]! + rz * off;
    pos.push(cx - (rx * width) / 2, y, cz - (rz * width) / 2, cx + (rx * width) / 2, y, cz + (rz * width) / 2);
    if (k > 0 && (every === 1 || (k - 1) % every === 0)) {
      const p = (k - 1) * 2;
      idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** A bridge: its middle, and half its length (m). */
export interface BridgeSpan {
  x: number;
  z: number;
  r: number;
}
/** Banks go down 4 m, but this far (m) by a bridge, where the ground drops to the river. */
const BANK_M = 4;
export const DEEP_BANK_M = 9;
/** How near a bridge's end the deep banks start (m). */
const DEEP_NEAR_M = 45;

/** The parts of a line's banks up to a bridge and on from it: the bridge itself has none. */
export function besideBridges(l: RoadLine, bridges: BridgeSpan[]): RoadLine[] {
  if (l.loop) return [l];
  for (const b of bridges) {
    let s = 0;
    let best = { d: Infinity, at: 0 };
    for (let i = 1; i < l.x.length; i++) {
      const dx = l.x[i]! - l.x[i - 1]!;
      const dz = l.z[i]! - l.z[i - 1]!;
      const len = Math.hypot(dx, dz);
      const t = Math.max(0, Math.min(1, ((b.x - l.x[i - 1]!) * dx + (b.z - l.z[i - 1]!) * dz) / (len * len || 1)));
      const d = Math.hypot(l.x[i - 1]! + dx * t - b.x, l.z[i - 1]! + dz * t - b.z);
      if (d < best.d) best = { d, at: s + len * t };
      s += len;
    }
    if (best.d > ROAD_W) continue; // another road's bridge
    return [subLine(l, 0, s - (best.at - b.r)), subLine(l, best.at + b.r, 0)].flatMap((p) => (p ? besideBridges(p, bridges.filter((o) => o !== b)) : []));
  }
  return [l];
}

/** Grass banks falling away from both road edges, so where the ground was sunk the road doesn't float. */
function verges(l: RoadLine, bridges: BridgeSpan[]): THREE.BufferGeometry {
  const n = l.x.length;
  const count = l.loop ? n + 1 : n;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < count; k++) {
    const i = k % n;
    const a = l.loop ? (i - 1 + n) % n : Math.max(0, i - 1);
    const b = l.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
    const h = Math.atan2(l.z[b]! - l.z[a]!, l.x[b]! - l.x[a]!);
    const rx = -Math.sin(h);
    const rz = Math.cos(h);
    const y = l.ele[i]!;
    // Four points across: outer-left, left edge, right edge, outer-right.
    const down = bridges.some((b) => Math.hypot(l.x[i]! - b.x, l.z[i]! - b.z) < b.r + DEEP_NEAR_M) ? DEEP_BANK_M : BANK_M;
    for (const [o, dy] of [[-(ROAD_W / 2 + down), -down], [-ROAD_W / 2, LIFT - 0.02], [ROAD_W / 2, LIFT - 0.02], [ROAD_W / 2 + down, -down]] as const)
      pos.push(l.x[i]! + rx * o, y + dy, l.z[i]! + rz * o);
    if (k > 0) {
      const p = (k - 1) * 4;
      const q = k * 4;
      idx.push(p, q, p + 1, p + 1, q, q + 1, p + 2, q + 2, p + 3, p + 3, q + 2, q + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** The part of an open line from `from` metres to `to` metres short of its end, ends interpolated. */
function subLine(l: RoadLine, from: number, to: number): RoadLine | null {
  if (l.loop || (from <= 0 && to <= 0)) return l;
  const n = l.x.length;
  const s = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1]! + Math.hypot(l.x[i]! - l.x[i - 1]!, l.z[i]! - l.z[i - 1]!));
  const a = Math.max(0, from);
  const b = s[n - 1]! - Math.max(0, to);
  if (b - a < 1) return null;
  const at = (d: number) => {
    let i = 1;
    while (i < n - 1 && s[i]! < d) i++;
    const f = (d - s[i - 1]!) / Math.max(1e-6, s[i]! - s[i - 1]!);
    const lerp = (v: ArrayLike<number>) => v[i - 1]! + (v[i]! - v[i - 1]!) * f;
    return [lerp(l.x), lerp(l.z), lerp(l.ele)] as const;
  };
  const x: number[] = [];
  const z: number[] = [];
  const e: number[] = [];
  const push = (p: readonly [number, number, number]) => (x.push(p[0]), z.push(p[1]), e.push(p[2]));
  push(at(a));
  for (let i = 0; i < n; i++) if (s[i]! > a + 0.5 && s[i]! < b - 0.5) push([l.x[i]!, l.z[i]!, l.ele[i]!]);
  push(at(b));
  return { x, z, ele: e, loop: false };
}

export function roadMeshes(lines: RoadLine[], mouths: JunctionMouth[] = [], giveWays: GiveWay[] = [], kerbArcs: RoadLine[] = [], bridges: BridgeSpan[] = [], grain?: Grain, country = new Country()): THREE.Object3D {
  const group = new THREE.Group();
  const bankM = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const grassy = (g: THREE.BufferGeometry) => {
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) country.grass(c.set('#8fb862'), pos.getX(i), pos.getZ(i), pos.getY(i)).toArray(col, i * 3);
    return g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  };
  const asphaltM = new THREE.MeshLambertMaterial({ color: '#4a4f57', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  grain?.apply(asphaltM, 'tarmac');
  grain?.apply(bankM, 'grass');
  // Paint takes the light like the road it's on: bright at noon, dim at dusk, shaded under trees.
  const white = new THREE.MeshLambertMaterial({ color: '#dcdcd8', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const dashes = new THREE.MeshLambertMaterial({ color: '#e4e4e0', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const paint = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  for (const l of lines) {
    const body = l.trimRoad ? subLine(l, l.trimRoad[0], l.trimRoad[1]) : l;
    if (!body) continue;
    const banked = l.trimBanks ? subLine(body, l.trimBanks[0], l.trimBanks[1]) : body;
    if (l.banks !== false && banked) {
      for (const part of besideBridges(banked, bridges)) {
        const bank = new THREE.Mesh(grassy(verges(part, bridges)), bankM);
        bank.receiveShadow = true;
        group.add(bank);
      }
    }
    const asphalt = new THREE.Mesh(roadStrip(body, ROAD_W, 0, LIFT), asphaltM);
    asphalt.receiveShadow = true;
    group.add(asphalt);
    const m = l.marks;
    if (!m) continue;
    for (const side of [0, 1] as const) {
      if (!m.edges[side]) continue;
      const part = subLine(l, m.trimStart[side], m.trimEnd[side]);
      if (part) paint(roadStrip(part, 0.15, (side ? 1 : -1) * (ROAD_W / 2 - 0.3), LIFT + 0.01), white);
    }
    const mid = m.dashes ? subLine(l, m.trimStart[2], m.trimEnd[2]) : null;
    if (mid) paint(roadStrip(mid, 0.14, 0, LIFT + 0.01, 2), dashes);
  }
  if (mouths.length) {
    group.add(new THREE.Mesh(mouthGeometry(mouths), asphaltM), new THREE.Mesh(grassy(mouthBanks(mouths)), bankM));
    group.children.at(-2)!.receiveShadow = true;
  }
  if (giveWays.length) paint(giveWayGeometry(giveWays), white);
  for (const k of kerbArcs) paint(roadStrip(k, 0.15, 0, LIFT + 0.01), white);
  return group;
}

/** Inside a mouth: the polygon from its node round the kerb. */
export function inMouth(m: JunctionMouth, x: number, z: number): boolean {
  let inside = false;
  let a: { x: number; z: number } = m.kerb[m.kerb.length - 1]!;
  let b: { x: number; z: number } = m;
  for (let i = 0; i <= m.kerb.length; i++) {
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    a = b;
    b = m.kerb[i]!;
  }
  return inside;
}

/** Each mouth as a fan from its node out to the kerb. */
function mouthGeometry(mouths: JunctionMouth[]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const m of mouths)
    for (let i = 1; i < m.kerb.length; i++) {
      const a = m.kerb[i - 1]!;
      const b = m.kerb[i]!;
      // Wound so the face points up whichever way the kerb runs round the node.
      const up = (a.x - m.x) * (b.z - m.z) - (a.z - m.z) * (b.x - m.x) < 0;
      const tri = up ? [m, a, b] : [m, b, a];
      for (const p of tri) pos.push(p.x, p.ele + LIFT + 0.002, p.z);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** A grass bank falling away outside each kerb, like a road's verges. */
function mouthBanks(mouths: JunctionMouth[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const m of mouths) {
    const base = pos.length / 3;
    m.kerb.forEach((k) => {
      const dx = k.x - m.x;
      const dz = k.z - m.z;
      const d = Math.hypot(dx, dz) || 1;
      pos.push(k.x, k.ele + LIFT - 0.02, k.z, k.x + (dx / d) * 4, k.ele - 4, k.z + (dz / d) * 4);
    });
    for (let i = 1; i < m.kerb.length; i++) {
      const p = base + (i - 1) * 2;
      idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Two rows of short dashes across the lane into the junction (the left lane: traffic keeps left). */
function giveWayGeometry(gws: GiveWay[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const quad = (pts: number[][]) => {
    const b = pos.length / 3;
    for (const p of pts) pos.push(p[0]!, p[1]!, p[2]!);
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  for (const g of gws) {
    const fx = Math.cos(g.heading);
    const fz = Math.sin(g.heading);
    // Left of the way in.
    const lx = Math.sin(g.heading);
    const lz = -Math.cos(g.heading);
    const y = g.ele + LIFT + 0.012;
    for (const back of [0, 0.7])
      for (let a = 0.15; a < ROAD_W / 2 - 0.4; a += 0.9) {
        const b = a + 0.55;
        const p = (along: number, across: number) => [g.x - fx * along + lx * across, y, g.z - fz * along + lz * across];
        quad([p(back, a), p(back, b), p(back + 0.3, b), p(back + 0.3, a)]);
      }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Face up, whichever way the quads were wound.
  const n = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return geo;
}
