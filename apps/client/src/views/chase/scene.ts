/**
 * View B: a low-poly 3D world around the route, seen from a chase camera
 * behind the rider. Loaded on demand (it pulls in Three.js), built once per
 * route, then `frame()` is called every animation frame.
 */
import * as THREE from 'three';
import { Barriers } from './barriers.ts';
import { Mist } from './mist.ts';
import {
  builtInWorld,
  DEFAULT_JERSEY_COLOUR,
  elevationAt,
  gradeAt,
  exits,
  findClimbs,
  coursesAlong,
  junctionCurves,
  type ExploredGrid,
  legEnds,
  pathPose,
  routePath,
  seededRandom,
  type GhostState,
  type Leg,
  type RiderLook,
  type Route,
  type RoutePath,
  type World,
  seaDepth,
  worldScenery,
} from '@neutron/core';
import { bank, carveForWater, sceneryMeshes, wet, type SceneryMeshes } from './landmarks.ts';
import { distantHills, type HillsOptions } from './hills.ts';
import { Rain } from './rain.ts';
import { turbineSites, turbines, type Turbines } from './turbines.ts';
import { summitFlag, summitSpot, type SummitFlag } from './flag.ts';
import { Birds } from './birds.ts';
import { skyLook, skyPref, type SkyLook, type SkyPref } from './sky.ts';
import { fieldBoundaries, type Boundaries } from './hedges.ts';
import { fieldLife, type Fields } from './fields.ts';
import { Lean } from './lean.ts';
import { makeCyclist, type Cyclist } from './rider.ts';
import { QualityGovernor, qualityPref, type DeviceHints, type QualityLevel } from './quality.ts';

/** What the device says about itself, for the starting quality. */
function deviceHints(r: THREE.WebGLRenderer): DeviceHints {
  let gpu: string | undefined;
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : undefined;
  } catch {
    /* not told */
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { coarse: matchMedia('(pointer: coarse)').matches, cores: nav.hardwareConcurrency || 4, memoryGb: nav.deviceMemory, gpu };
}

export const ROAD_W = 6;
/** The road sits this far above the ground under it so the two never fight. */
export const LIFT = 0.25;
/** The ground stays at least this far below the road's centre-line height. */
const CLEAR = 0.1;
const CELL = 100;

export const GHOST_COLOURS: Record<GhostState['kind'], string> = { pr: '#bc8cff', self: '#58a6ff', bot: '#9aa4ae' };

/** The afternoon sun's bearing (x, z); a look turns the sun from here (sky.ts). */
const SUN_BEARING = new THREE.Vector2(-60, -35).normalize();
/** Towards the sun, for a look: its bearing turned by `azDeg`, `elevDeg` up. */
function sunDirection(elevDeg: number, azDeg: number, out: THREE.Vector3): THREE.Vector3 {
  const a = (azDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const e = (elevDeg * Math.PI) / 180;
  return out
    .set((SUN_BEARING.x * c - SUN_BEARING.y * sn) * Math.cos(e), Math.sin(e), (SUN_BEARING.x * sn + SUN_BEARING.y * c) * Math.cos(e))
    .normalize();
}
/** Auto drifts with the clock and the weather: update the light this often (ms), and the far hills' colouring less often. */
const SKY_RECHECK_MS = 5_000;
const HILLS_RECOLOUR_MS = 60_000;
/** Half the shadow box's width (m), and how far ahead of the rider its centre sits (most of what's seen is ahead). */
const SHADOW_HALF = 32;
const SHADOW_AHEAD = 16;

/**
 * Fog as haze, not a wall: up to the quality level's fog distance it thickens to HAZE_MAX,
 * so far hills still show as pale shapes, then closes completely by FOG_END, where the
 * world is cut off and the backdrop (sky and distant hills) takes over.
 */
const FOG_END = 6000;
const HAZE_MAX = 0.8;
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
  'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
  `float fogFactor = ${HAZE_MAX.toFixed(2)} * smoothstep( fogNear, fogFar, vFogDepth ) + ${(1 - HAZE_MAX).toFixed(2)} * smoothstep( fogFar, ${FOG_END.toFixed(1)}, vFogDepth );`,
);
const SAND = new THREE.Color('#d9c89a');
const MUD = new THREE.Color('#7d7454');
/** Above this height (m) the ground turns to moor, and trees thin out up to the treeline. */
const MOOR_FROM = 360;
const TREELINE = 520;
const MOOR = ['#8f7f4e', '#7d6670', '#97935a', '#86724a'].map((c) => new THREE.Color(c));

// ------------------------------------------------------------------ ground shape

/** Value noise on a hashed lattice, summed over three scales: rolling country. */
function makeNoise(seed: number) {
  const h = (ix: number, iz: number) => {
    let n = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ seed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, z: number) => {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = smooth(x - ix);
    const fz = smooth(z - iz);
    const a = h(ix, iz);
    const b = h(ix + 1, iz);
    const c = h(ix, iz + 1);
    const d = h(ix + 1, iz + 1);
    return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * 2 - 1;
  };
  return (x: number, z: number) => value(x / 900, z / 900) * 0.6 + value(x / 320, z / 320) * 0.3 + value(x / 110, z / 110) * 0.1;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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
  return { x: path.x, z: path.z, ele: route.points.map((p) => p.ele), loop: route.loop, marks: FULL_MARKS() };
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

/**
 * The ground: follows the road closely near it, and turns into hills and
 * valleys further away, around the road's general height.
 */
export class Ground {
  private cells = new Map<string, number[]>();
  private noise: (x: number, z: number) => number;
  // Coarse "general height" field, so far-off ground follows the route's climbs.
  private field: Float32Array;
  private fx0: number;
  private fz0: number;
  private fn: number;
  private fm: number;
  private F: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** The built ground mesh's height, once there is one (it can sit lower than `height` near the road). */
  surface: ((x: number, z: number) => number | null) | null = null;

  /** Every road point, all roads together. */
  private px: Float64Array;
  private pz: Float64Array;
  private pe: Float32Array;

  constructor(lines: RoadLine[], seed: number) {
    const total = lines.reduce((a, l) => a + l.x.length, 0);
    this.px = new Float64Array(total);
    this.pz = new Float64Array(total);
    this.pe = new Float32Array(total);
    let o = 0;
    for (const l of lines)
      for (let i = 0; i < l.x.length; i++, o++) {
        this.px[o] = l.x[i]!;
        this.pz[o] = l.z[i]!;
        this.pe[o] = l.ele[i]!;
      }
    this.noise = makeNoise(seed);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < total; i++) {
      const x = this.px[i]!;
      const z = this.pz[i]!;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push(i);
    }
    const margin = 1500;
    this.minX = minX - margin;
    this.maxX = maxX + margin;
    this.minZ = minZ - margin;
    this.maxZ = maxZ + margin;

    // General height: average road height per 250 m cell, then spread out into the empty cells.
    const F = 250;
    this.fx0 = this.minX;
    this.fz0 = this.minZ;
    this.fn = Math.ceil((this.maxX - this.minX) / F) + 1;
    this.fm = Math.ceil((this.maxZ - this.minZ) / F) + 1;
    const sum = new Float32Array(this.fn * this.fm);
    const cnt = new Float32Array(this.fn * this.fm);
    let mean = 0;
    for (let i = 0; i < total; i++) {
      const gx = Math.round((this.px[i]! - this.fx0) / F);
      const gz = Math.round((this.pz[i]! - this.fz0) / F);
      sum[gz * this.fn + gx]! += this.pe[i]!;
      cnt[gz * this.fn + gx]! += 1;
      mean += this.pe[i]!;
    }
    mean /= Math.max(1, total);
    const f = new Float32Array(this.fn * this.fm).fill(mean);
    const fixed = new Uint8Array(this.fn * this.fm);
    for (let i = 0; i < f.length; i++)
      if (cnt[i]) {
        f[i] = sum[i]! / cnt[i]!;
        fixed[i] = 1;
      }
    for (let it = 0; it < 120; it++)
      for (let z = 0; z < this.fm; z++)
        for (let x = 0; x < this.fn; x++) {
          const i = z * this.fn + x;
          if (fixed[i]) continue;
          let s = 0;
          let k = 0;
          if (x > 0) (s += f[i - 1]!), k++;
          if (x < this.fn - 1) (s += f[i + 1]!), k++;
          if (z > 0) (s += f[i - this.fn]!), k++;
          if (z < this.fm - 1) (s += f[i + this.fn]!), k++;
          f[i] = s / k;
        }
    this.field = f;
    this.F = F;
  }

  private general(x: number, z: number): number {
    const gx = Math.max(0, Math.min(this.fn - 1.001, (x - this.fx0) / this.F));
    const gz = Math.max(0, Math.min(this.fm - 1.001, (z - this.fz0) / this.F));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const f = this.field;
    const n = this.fn;
    const a = f[iz * n + ix]!;
    const b = f[iz * n + ix + 1]!;
    const c = f[(iz + 1) * n + ix]!;
    const d = f[(iz + 1) * n + ix + 1]!;
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }

  /** Nearest road point within `maxR` metres: its distance and road height. */
  nearest(x: number, z: number, maxR = 320): { dist: number; ele: number } | null {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const r = Math.ceil(maxR / CELL);
    let best = maxR * maxR;
    let bi = -1;
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        const c = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!c) continue;
        for (const i of c) {
          const ex = this.px[i]! - x;
          const ez = this.pz[i]! - z;
          const q = ex * ex + ez * ez;
          if (q < best) {
            best = q;
            bi = i;
          }
        }
      }
    return bi < 0 ? null : { dist: Math.sqrt(best), ele: this.pe[bi]! };
  }

  /** A random road point (for scattering trees near roads). */
  roadPoint(r: number): { x: number; z: number } {
    const i = Math.min(this.px.length - 1, Math.floor(r * this.px.length));
    return { x: this.px[i]!, z: this.pz[i]! };
  }

  /** Hills: 0 at the road, up to ±70 m well away from it. */
  hills(x: number, z: number): number {
    return this.noise(x, z) * 70 + 12;
  }

  /** Woods here (trees grow thickly), open fields elsewhere: the same noise as the hills. */
  wooded(x: number, z: number): boolean {
    return this.hills(x, z) - 12 >= -10;
  }

  /** Height to stand things on: the built mesh where there is one, else the modelled ground. */
  surfaceAt(x: number, z: number): number {
    return this.surface?.(x, z) ?? this.height(x, z).h;
  }

  /** Distance to the nearest road centre line, looking up to `maxR` metres away (Infinity beyond). */
  roadDistance(x: number, z: number, maxR = 40): number {
    if (this.paved(x, z)) return 0;
    return this.nearest(x, z, maxR)?.dist ?? Infinity;
  }

  /** Junction corners filled with asphalt: the middle of a wide one is well away from any centre line. */
  mouths: JunctionMouth[] = [];

  /** On the asphalt of a junction's filled corner. */
  paved(x: number, z: number): boolean {
    return this.mouths.some((m) => Math.abs(m.x - x) < 120 && Math.abs(m.z - z) < 120 && inMouth(m, x, z));
  }

  /** Reshapes the ground after the roads are in (the sea and rivers): height in, height out. */
  shape?: (x: number, z: number, h: number, roadDist: number) => number;
  /** Ground not to put trees on (water and its banks). */
  wet?: (x: number, z: number) => boolean;
  /** Sand colour here (a beach), 0–1. */
  sand?: (x: number, z: number) => number;
  /** Mud colour here (a river bank), 0–1. */
  mud?: (x: number, z: number) => number;

  /**
   * The road height to shape the ground from near (x, z): the nearest road's, blended with
   * other roads close by (weighted by inverse distance), so the slope between the arms of a
   * hairpin, or two roads at different heights, runs smoothly instead of stepping halfway.
   */
  private roadEle(x: number, z: number, nearest: { dist: number; ele: number }): number {
    if (nearest.dist > 150) return nearest.ele;
    const reach = nearest.dist + 110;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const r = Math.ceil(reach / CELL);
    let sw = 0;
    let se = 0;
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        const c = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!c) continue;
        for (const i of c) {
          const q = (this.px[i]! - x) ** 2 + (this.pz[i]! - z) ** 2;
          if (q > reach * reach) continue;
          const w = 1 / (q + 9) ** 2;
          sw += w;
          se += w * this.pe[i]!;
        }
      }
    return sw > 0 ? se / sw : nearest.ele;
  }

  height(x: number, z: number): { h: number; dist: number } {
    const far = this.general(x, z) + this.hills(x, z);
    const nearest = this.nearest(x, z);
    if (!nearest) return { h: this.shape ? this.shape(x, z, far, Infinity) : far, dist: Infinity };
    const near = { dist: nearest.dist, ele: this.roadEle(x, z, nearest) };
    const t = smoothstep(ROAD_W / 2 + 3, 260, near.dist);
    const h = near.ele - 0.3 + (far - near.ele + 0.3) * t;
    return { h: this.shape ? this.shape(x, z, h, near.dist) : h, dist: near.dist };
  }
}

// ------------------------------------------------------------------ meshes

/**
 * Height of a triangle mesh straight below (x, z), or null off the mesh:
 * triangles are bucketed on a coarse grid, then a point-in-triangle test.
 */
export function groundSampler(pos: ArrayLike<number>, idx: ArrayLike<number>): (x: number, z: number) => number | null {
  const find = meshLocator(pos, idx);
  return (x, z) => find(x, z)?.y ?? null;
}

/** The triangle (index into `idx`) straight below (x, z), and the mesh height there. */
function meshLocator(pos: ArrayLike<number>, idx: ArrayLike<number>): (x: number, z: number) => { t: number; y: number } | null {
  const B = 64;
  const buckets = new Map<number, number[]>();
  const key = (bx: number, bz: number) => bx * 100003 + bz;
  for (let t = 0; t < idx.length; t += 3) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let j = 0; j < 3; j++) {
      const v = idx[t + j]! * 3;
      x0 = Math.min(x0, pos[v]!);
      x1 = Math.max(x1, pos[v]!);
      z0 = Math.min(z0, pos[v + 2]!);
      z1 = Math.max(z1, pos[v + 2]!);
    }
    for (let bx = Math.floor(x0 / B); bx <= Math.floor(x1 / B); bx++)
      for (let bz = Math.floor(z0 / B); bz <= Math.floor(z1 / B); bz++) {
        const k = key(bx, bz);
        let list = buckets.get(k);
        if (!list) buckets.set(k, (list = []));
        list.push(t);
      }
  }
  return (x, z) => {
    const list = buckets.get(key(Math.floor(x / B), Math.floor(z / B)));
    if (!list) return null;
    for (const t of list) {
      const a = idx[t]! * 3;
      const b = idx[t + 1]! * 3;
      const c = idx[t + 2]! * 3;
      const det = (pos[b + 2]! - pos[c + 2]!) * (pos[a]! - pos[c]!) + (pos[c]! - pos[b]!) * (pos[a + 2]! - pos[c + 2]!);
      if (det === 0) continue;
      const u = ((pos[b + 2]! - pos[c + 2]!) * (x - pos[c]!) + (pos[c]! - pos[b]!) * (z - pos[c + 2]!)) / det;
      const v = ((pos[c + 2]! - pos[a + 2]!) * (x - pos[c]!) + (pos[a]! - pos[c]!) * (z - pos[c + 2]!)) / det;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      return { t, y: u * pos[a + 1]! + v * pos[b + 1]! + (1 - u - v) * pos[c + 1]! };
    }
    return null;
  };
}

/** Ground triangles span tens of metres, so on hills they can rise through the road: push them back under. */
function sinkUnderRoad(pos: Float32Array, idx: number[], lines: RoadLine[], mouths: JunctionMouth[] = []): void {
  // Sample across the road and just past its edges, at every road point and halfway between.
  const offs = [-(ROAD_W / 2 + 0.6), -ROAD_W / 4, 0, ROAD_W / 4, ROAD_W / 2 + 0.6];
  const samples: { x: number; z: number; y: number }[] = [];
  for (const l of lines) {
    const n = l.x.length;
    const last = l.loop ? n : n - 1;
    for (let k = 0; k < last; k++) {
      const i = k;
      const j = (k + 1) % n;
      const h = Math.atan2(l.z[j]! - l.z[i]!, l.x[j]! - l.x[i]!);
      const rx = -Math.sin(h);
      const rz = Math.cos(h);
      for (const f of [0, 0.5, 1]) {
        const cx = l.x[i]! + (l.x[j]! - l.x[i]!) * f;
        const cz = l.z[i]! + (l.z[j]! - l.z[i]!) * f;
        const y = l.ele[i]! + (l.ele[j]! - l.ele[i]!) * f - CLEAR;
        for (const o of offs) samples.push({ x: cx + rx * o, z: cz + rz * o, y });
      }
    }
  }
  // Junction mouths: from the node out to just past the kerb.
  for (const m of mouths)
    for (const k of m.kerb)
      for (const f of [0.25, 0.5, 0.75, 1, 1.12])
        samples.push({ x: m.x + (k.x - m.x) * f, z: m.z + (k.z - m.z) * f, y: Math.min(m.ele, k.ele) - CLEAR });
  // Lowering only ever lowers, so a few passes settle it.
  for (let pass = 0; pass < 6; pass++) {
    const find = meshLocator(pos, idx);
    let moved = false;
    for (const s of samples) {
      const hit = find(s.x, s.z);
      if (!hit || hit.y <= s.y) continue;
      for (let j = 0; j < 3; j++) pos[idx[hit.t + j]! * 3 + 1]! -= hit.y - s.y + 0.05;
      moved = true;
    }
    if (!moved) break;
  }
}

/** An area where the ground is modelled finer (around a bridge, where a narrow river runs under a road). */
export interface DetailPatch {
  /** Cell size inside the patch (m); 6 when not given. */
  cell?: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export function groundMesh(g: Ground, lines: RoadLine[], mouths: JunctionMouth[] = [], patches: DetailPatch[] = []): THREE.Mesh {
  const extent = Math.max(g.maxX - g.minX, g.maxZ - g.minZ);
  const step = Math.max(18, Math.min(60, extent / 280));
  const nx = Math.ceil((g.maxX - g.minX) / step) + 1;
  const nz = Math.ceil((g.maxZ - g.minZ) / step) + 1;
  // Patches as whole cells of the coarse grid.
  const wins = patches
    .map((p) => ({
      ix0: Math.max(1, Math.floor((p.x0 - g.minX) / step)),
      ix1: Math.min(nx - 2, Math.ceil((p.x1 - g.minX) / step)),
      iz0: Math.max(1, Math.floor((p.z0 - g.minZ) / step)),
      iz1: Math.min(nz - 2, Math.ceil((p.z1 - g.minZ) / step)),
      sub: Math.max(1, Math.ceil(step / (p.cell ?? 6))),
    }))
    .filter((w) => w.ix1 > w.ix0 && w.iz1 > w.iz0);
  const inWin = (ix: number, iz: number, cell: boolean) =>
    wins.some((w) => ix >= w.ix0 && iz >= w.iz0 && (cell ? ix < w.ix1 && iz < w.iz1 : ix <= w.ix1 && iz <= w.iz1));
  const fineCount = wins.reduce((a, w) => a + ((w.ix1 - w.ix0) * w.sub + 1) * ((w.iz1 - w.iz0) * w.sub + 1), 0);
  const total = nx * nz + fineCount;
  const pos = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const c = new THREE.Color();
  const grass = [new THREE.Color('#5f9e4b'), new THREE.Color('#6fae55'), new THREE.Color('#4f8a3f'), new THREE.Color('#86b75a')];
  const verge = new THREE.Color('#9cbf6b');
  const rock = new THREE.Color('#8d8a7e');
  const rnd = seededRandom(7);
  const put = (i: number, x: number, z: number, h: number, dist: number) => {
    pos[i * 3] = x;
    pos[i * 3 + 1] = h;
    pos[i * 3 + 2] = z;
    c.copy(grass[Math.floor(rnd() * grass.length)]!);
    if (dist < 14) c.lerp(verge, 0.5);
    // Moorland on the high tops: bracken, heather and rough grass instead of meadow.
    if (h > MOOR_FROM) c.lerp(MOOR[Math.floor(rnd() * MOOR.length)]!, Math.min(0.85, (h - MOOR_FROM) / 90));
    const high = g.hills(x, z);
    if (high > 55) c.lerp(rock, Math.min(1, (high - 55) / 20));
    const sand = g.sand?.(x, z) ?? 0;
    if (sand > 0) c.lerp(SAND, sand);
    const mud = g.mud?.(x, z) ?? 0;
    if (mud > 0) c.lerp(MUD, mud * 0.6);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  };
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      // A little jitter breaks the grid up, for the faceted low-poly look (not where a patch joins on).
      let jx = ix > 0 && ix < nx - 1 ? (rnd() - 0.5) * step * 0.5 : 0;
      let jz = iz > 0 && iz < nz - 1 ? (rnd() - 0.5) * step * 0.5 : 0;
      if (inWin(ix, iz, false)) jx = jz = 0;
      const x = g.minX + ix * step + jx;
      const z = g.minZ + iz * step + jz;
      const { h, dist } = g.height(x, z);
      put(iz * nx + ix, x, z, h, dist);
    }
  const idx: number[] = [];
  for (let iz = 0; iz < nz - 1; iz++)
    for (let ix = 0; ix < nx - 1; ix++) {
      if (inWin(ix, iz, true)) continue;
      const a = iz * nx + ix;
      const b = a + 1;
      const d = a + nx;
      const e = d + 1;
      // Alternate the diagonal for a less regular mesh.
      if ((ix + iz) % 2) idx.push(a, d, b, b, d, e);
      else idx.push(a, d, e, a, e, b);
    }
  // The patches: each coarse cell split `sub` × `sub`. Their edge points sit on the coarse
  // grid's edges and take its heights (set again after sinking), so there are no cracks.
  const edges: { i: number; a: number; b: number; t: number }[] = [];
  let next = nx * nz;
  for (const w of wins) {
    const sub = w.sub;
    const cols = (w.ix1 - w.ix0) * sub + 1;
    const rows = (w.iz1 - w.iz0) * sub + 1;
    const base = next;
    for (let r = 0; r < rows; r++)
      for (let k = 0; k < cols; k++) {
        const i = next++;
        const x = g.minX + (w.ix0 + k / sub) * step;
        const z = g.minZ + (w.iz0 + r / sub) * step;
        const { h, dist } = g.height(x, z);
        put(i, x, z, h, dist);
        const onX = r === 0 || r === rows - 1;
        const onZ = k === 0 || k === cols - 1;
        if (onX || onZ) {
          // Along a boundary row: between two coarse points in x; along a column: in z.
          const cz = w.iz0 + r / sub;
          const cx = w.ix0 + k / sub;
          if (onX) {
            const ia = Math.floor(cx);
            const t = cx - ia;
            const izc = Math.round(cz);
            edges.push({ i, a: izc * nx + ia, b: izc * nx + Math.min(nx - 1, ia + 1), t });
          } else {
            const ia = Math.floor(cz);
            const t = cz - ia;
            const ixc = Math.round(cx);
            edges.push({ i, a: ia * nx + ixc, b: Math.min(nz - 1, ia + 1) * nx + ixc, t });
          }
        }
      }
    for (let r = 0; r < rows - 1; r++)
      for (let k = 0; k < cols - 1; k++) {
        const a = base + r * cols + k;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        if ((r + k) % 2) idx.push(a, d, b, b, d, e);
        else idx.push(a, d, e, a, e, b);
      }
  }
  const seal = () => {
    for (const e of edges) pos[e.i * 3 + 1] = pos[e.a * 3 + 1]! + (pos[e.b * 3 + 1]! - pos[e.a * 3 + 1]!) * e.t;
  };
  seal();
  sinkUnderRoad(pos, idx, lines, mouths);
  seal();
  g.surface = groundSampler(pos, idx);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  // Flat colour per face: a non-indexed copy takes each face's first vertex colour.
  const flat = geo.toNonIndexed();
  const fc = flat.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < fc.count; i += 3) {
    fc.setXYZ(i + 1, fc.getX(i), fc.getY(i), fc.getZ(i));
    fc.setXYZ(i + 2, fc.getX(i), fc.getY(i), fc.getZ(i));
  }
  flat.computeVertexNormals();
  geo.dispose();
  const mesh = new THREE.Mesh(flat, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  mesh.receiveShadow = true;
  return mesh;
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

/** Grass banks falling away from both road edges, so where the ground was sunk the road doesn't float. */
function verges(l: RoadLine, skip?: (x: number, z: number) => boolean): THREE.BufferGeometry {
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
    for (const [o, dy] of [[-(ROAD_W / 2 + 4), -4], [-ROAD_W / 2, LIFT - 0.02], [ROAD_W / 2, LIFT - 0.02], [ROAD_W / 2 + 4, -4]] as const)
      pos.push(l.x[i]! + rx * o, y + dy, l.z[i]! + rz * o);
    if (k > 0 && !skip?.(l.x[i]!, l.z[i]!)) {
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

function roadMeshes(lines: RoadLine[], mouths: JunctionMouth[] = [], giveWays: GiveWay[] = [], kerbArcs: RoadLine[] = [], bridges: { x: number; z: number; r: number }[] = []): THREE.Object3D {
  const group = new THREE.Group();
  const bankM = new THREE.MeshLambertMaterial({ color: '#8fb862', side: THREE.DoubleSide });
  const asphaltM = new THREE.MeshLambertMaterial({ color: '#4a4f57', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const white = new THREE.MeshBasicMaterial({ color: '#e8e8e8', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const dashes = new THREE.MeshBasicMaterial({ color: '#f0f0f0', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const l of lines) {
    const body = l.trimRoad ? subLine(l, l.trimRoad[0], l.trimRoad[1]) : l;
    if (!body) continue;
    const banked = l.trimBanks ? subLine(body, l.trimBanks[0], l.trimBanks[1]) : body;
    if (l.banks !== false && banked) {
      const overWater = bridges.length ? (x: number, z: number) => bridges.some((b) => Math.hypot(x - b.x, z - b.z) < b.r) : undefined;
      const bank = new THREE.Mesh(verges(banked, overWater), bankM);
      bank.receiveShadow = true;
      group.add(bank);
    }
    const asphalt = new THREE.Mesh(roadStrip(body, ROAD_W, 0, LIFT), asphaltM);
    asphalt.receiveShadow = true;
    group.add(asphalt);
    const m = l.marks;
    if (!m) continue;
    for (const side of [0, 1] as const) {
      if (!m.edges[side]) continue;
      const part = subLine(l, m.trimStart[side], m.trimEnd[side]);
      if (part) group.add(new THREE.Mesh(roadStrip(part, 0.15, (side ? 1 : -1) * (ROAD_W / 2 - 0.3), LIFT + 0.01), white));
    }
    const mid = m.dashes ? subLine(l, m.trimStart[2], m.trimEnd[2]) : null;
    if (mid) group.add(new THREE.Mesh(roadStrip(mid, 0.14, 0, LIFT + 0.01, 2), dashes));
  }
  if (mouths.length) {
    group.add(new THREE.Mesh(mouthGeometry(mouths), asphaltM), new THREE.Mesh(mouthBanks(mouths), bankM));
    group.children.at(-2)!.receiveShadow = true;
  }
  if (giveWays.length) group.add(new THREE.Mesh(giveWayGeometry(giveWays), white));
  for (const k of kerbArcs) group.add(new THREE.Mesh(roadStrip(k, 0.15, 0, LIFT + 0.01), white));
  return group;
}

/** Inside a mouth: the polygon from its node round the kerb. */
function inMouth(m: JunctionMouth, x: number, z: number): boolean {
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

/** Beside a junction, as near as there's room off the asphalt (further out where wide corners fill the middle). */
export function signpostSpot(g: Ground, n: { x: number; z: number }): { x: number; z: number; gap: number } {
  let best = { x: n.x + 8, z: n.z + 8, gap: -1 };
  for (let r = 9; r <= 45 && best.gap < ROAD_W / 2 + 2; r += 3)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = n.x + Math.cos(a) * r;
      const z = n.z + Math.sin(a) * r;
      const gap = Math.min(40, g.roadDistance(x, z));
      if (gap > best.gap) best = { x, z, gap };
    }
  return best;
}

/** Where roads meet: a disc of asphalt over the joins, and a signpost naming the place and the roads out. */
function junctions(world: World, g: Ground): THREE.Object3D {
  const group = new THREE.Group();
  const asphaltM = new THREE.MeshLambertMaterial({ color: '#4a4f57', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const postMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
  for (const n of world.nodes) {
    const ways = exits(world, n.id);
    if (ways.length < 2) continue;
    const pad = new THREE.Mesh(new THREE.CircleGeometry(ROAD_W / 2 + 0.05, 28), asphaltM);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(n.x, n.ele + LIFT + 0.005, n.z);
    pad.receiveShadow = true;
    group.add(pad);
    if (ways.length < 3) continue;
    // The signpost stands off the corner between two roads, clear of all of them.
    const best = signpostSpot(g, n);
    const y = g.surface?.(best.x, best.z) ?? n.ele;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.2, 0.14), postMat);
    post.position.set(best.x, y + 1.6, best.z);
    post.castShadow = true;
    const label = textSprite(n.name ?? n.id, '#0d1117', '#f5f5f5');
    label.position.set(best.x, y + 3.6, best.z);
    const roads = [...new Set(ways.map((w) => world.roads.find((r) => r.id === w.road)!.name))].join(' · ');
    const sub = textSprite(roads, '#f5f5f5', 'rgba(35,95,55,0.9)');
    sub.scale.multiplyScalar(0.7);
    sub.position.set(best.x, y + 2.9, best.z);
    group.add(post, label, sub);
    if (n.gateTo) {
      // At a gate of the ring road: the courses that set off this way, one to a line.
      const names = ways.filter((w) => !world.roads.find((r) => r.id === w.road)!.ringOf && legEnds(world, w).to !== n.gateTo).flatMap((w) => coursesAlong(world, w).map((c) => c.name));
      names.forEach((name, i) => {
        const s = textSprite(name, '#0d1117', 'rgba(240,180,41,0.92)');
        s.scale.multiplyScalar(0.6);
        s.position.set(best.x, y + 4.5 + (names.length - 1 - i) * 0.55, best.z);
        group.add(s);
      });
    }
  }
  return group;
}

/** Where wild trees stand: off the roads and junctions, out of the water, thinning out up high. */
export function treeSpots(g: Ground, lengthM: number, seed: number, skip?: (x: number, z: number) => boolean): { x: number; y: number; z: number; s: number; c: number }[] {
  // Most trees go where you can see them: within a few hundred metres of the road.
  const want = Math.min(12000, Math.round(lengthM * 0.35) + 1500);
  const rnd = seededRandom(seed ^ 0x5eed);
  const spots: { x: number; y: number; z: number; s: number; c: number }[] = [];
  for (let tries = 0; spots.length < want && tries < want * 6; tries++) {
    let x: number;
    let z: number;
    if (rnd() < 0.85) {
      const c = g.roadPoint(rnd());
      const r = 10 + Math.pow(rnd(), 1.6) * 600;
      const a = rnd() * Math.PI * 2;
      x = c.x + Math.cos(a) * r;
      z = c.z + Math.sin(a) * r;
    } else {
      x = g.minX + rnd() * (g.maxX - g.minX);
      z = g.minZ + rnd() * (g.maxZ - g.minZ);
    }
    // Woods and copses where the noise says so, open fields elsewhere; never on the road.
    if (!g.wooded(x, z) && rnd() > 0.25) continue;
    const { h, dist } = g.height(x, z);
    if (dist < ROAD_W / 2 + 5 || g.paved(x, z) || g.wet?.(x, z) || skip?.(x, z)) continue;
    // Fewer trees up on the moor, none above the treeline.
    if (h > MOOR_FROM && rnd() < (h - MOOR_FROM) / (TREELINE - MOOR_FROM)) continue;
    spots.push({ x, y: g.surface?.(x, z) ?? h, z, s: 0.7 + rnd() * 0.9, c: rnd() });
  }
  return spots;
}

function trees(spots: { x: number; y: number; z: number; s: number; c: number }[]): THREE.Object3D {
  const crownGeo = new THREE.ConeGeometry(2.2, 6, 6);
  crownGeo.translate(0, 5.5, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 2.6, 5);
  trunkGeo.translate(0, 1.3, 0);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ flatShading: true }), spots.length);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#6b4a2f', flatShading: true }), spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const palette = ['#2f6b3a', '#3d7d3f', '#2a5e36', '#4a8a45', '#56783a'].map((c) => new THREE.Color(c));
  spots.forEach((p, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.c * 6.28);
    m.compose(v.set(p.x, p.y - 0.3, p.z), q, sc.set(p.s, p.s * (0.85 + p.c * 0.4), p.s));
    crowns.setMatrixAt(i, m);
    trunks.setMatrixAt(i, m);
    crowns.setColorAt(i, palette[Math.floor(p.c * palette.length)]!);
  });
  crowns.castShadow = true;
  trunks.castShadow = true;
  const group = new THREE.Group();
  group.add(crowns, trunks);
  group.userData.total = spots.length;
  return group;
}

function textSprite(text: string, colour: string, bg = 'rgba(13,17,23,0.75)'): THREE.Sprite {
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d')!;
  const font = 'bold 40px system-ui, sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 28;
  cv.width = w;
  cv.height = 60;
  ctx.font = font;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, 60, 14);
  ctx.fill();
  ctx.fillStyle = colour;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 14, 32);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, fog: false }));
  sp.scale.set((w / 60) * 0.9, 0.9, 1);
  return sp;
}

function chequerTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 16;
  const ctx = cv.getContext('2d')!;
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#111' : '#f5f5f5';
      ctx.fillRect(i * 8, j * 8, 8, 8);
    }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Roadside furniture: km boards, a start/finish arch, flags at climb summits. */
/** Posts and flags show from this far ahead (m): less than a lap of a ring road, so the next lap's don't show on this one. */
const POST_AHEAD_M = 1200;
const POST_BEHIND_M = 100;

function furniture(route: Route, path: RoutePath): THREE.Object3D {
  const group = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
  const at = (d: number, side: number) => {
    const p = pathPose(route, path, d);
    const rx = -Math.sin(p.heading);
    const rz = Math.cos(p.heading);
    return { x: p.x + rx * side, z: p.z + rz * side, y: elevationAt(route, d), heading: p.heading };
  };
  for (let km = 1; km * 1000 < route.lengthM; km++) {
    const p = at(km * 1000, ROAD_W / 2 + 1.2);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), postMat);
    post.position.set(p.x, p.y + 1.1, p.z);
    const label = textSprite(`${km} km`, '#0d1117', '#f5f5f5');
    label.position.set(p.x, p.y + 2.6, p.z);
    post.userData.atD = label.userData.atD = km * 1000;
    group.add(post, label);
  }
  // Start / finish arch.
  const arch = (d: number) => {
    const p = at(d, 0);
    const a = new THREE.Group();
    const leg = new THREE.BoxGeometry(0.35, 5, 0.35);
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(leg, postMat);
      m.position.set(0, 2.5, s * (ROAD_W / 2 + 0.6));
      m.castShadow = true;
      a.add(m);
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.9, ROAD_W + 1.6), new THREE.MeshBasicMaterial({ map: chequerTexture() }));
    banner.position.set(0, 5, 0);
    banner.castShadow = true;
    a.add(banner);
    a.position.set(p.x, p.y, p.z);
    a.rotation.y = -p.heading;
    group.add(a);
  };
  // In a world, an arch wherever the course comes round to its start/finish again.
  for (const d of route.lapLinesM ?? [0]) if (d < route.lengthM) arch(d);
  // A ride road in a world has no finish: its end is just as far as it's planned.
  if (!route.loop && !route.world && !route.lapLinesM) arch(route.lengthM);
  // Summit flags.
  const flagMat = new THREE.MeshLambertMaterial({ color: '#e5534b', side: THREE.DoubleSide });
  for (const c of findClimbs(route)) {
    const p = at(c.endM, -(ROAD_W / 2 + 1.5));
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.5, 5), postMat);
    pole.position.set(p.x, p.y + 1.75, p.z);
    const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.4, -0.45), new THREE.Vector2(0, -0.9)]);
    const flag = new THREE.Mesh(new THREE.ShapeGeometry(shape), flagMat);
    flag.position.set(p.x, p.y + 3.5, p.z);
    flag.rotation.y = -p.heading;
    const label = textSprite(`${Math.round(c.avgGrade * 1000) / 10} % · ${(c.lengthM / 1000).toFixed(1)} km`, '#ffd8d3');
    label.position.set(p.x, p.y + 4.6, p.z);
    for (const o of [pole, flag, label]) o.userData.atD = c.endM;
    group.add(pole, flag, label);
  }
  return group;
}

/** Free the geometry, materials and textures under an object. */
function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (x as THREE.MeshBasicMaterial).map?.dispose();
      x.dispose();
    }
  });
}

// ------------------------------------------------------------------ cyclist

// ------------------------------------------------------------------ the scene

/** Tuck when freewheeling faster than this (m/s, about 38 km/h) down a grade steeper than this. */
const TUCK_SPEED_MS = 10.5;
const TUCK_GRADE = -0.02;

/** How long turning round takes to show. */
const TURN_ROUND_S = 2.2;

export interface ChaseFrame {
  d: number;
  dt: number;
  cadenceRpm: number;
  riding: boolean;
  standing: boolean;
  ghosts: GhostState[];
  /** Where across the road the rider is (m from the centre line, + = right). */
  lateralM: number;
}

export class ChaseScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.3, FOG_END);
  /** The ring of distant hills; follows the camera. */
  private hills: THREE.Mesh;
  /** Hedges and stone walls. */
  private boundaries!: Boundaries;
  /** Sheep, cows and hay bales. */
  private fields!: Fields;
  private turbines!: Turbines;
  private flag: SummitFlag | null = null;
  private birds!: Birds;
  private ahead = new THREE.Vector3();
  /** How far away hedges, walls and field life are still drawn (by quality level). */
  private detailView = 900;
  /** Sky and hills, drawn before the world. */
  private backdrop = new THREE.Scene();
  private sun: THREE.DirectionalLight;
  private sunSprite!: THREE.Sprite;
  private hemi!: THREE.HemisphereLight;
  /** Towards the sun, and the look it comes from (time of day and weather). */
  private sunDir = new THREE.Vector3();
  private look!: SkyLook;
  private skyChoice: SkyPref = skyPref();
  private skyCheckedAt = 0;
  private hillsColouredAt = -Infinity;
  private skyTex: THREE.Texture | null = null;
  private rain: Rain | null = null;
  /** What the distant hills are built from (they're rebuilt when the sky changes colour). */
  private hillOpts!: Omit<HillsOptions, 'horizon' | 'sun'>;
  private fogFar = 2600;
  private path: RoutePath;
  private ground: Ground;
  private rider: Cyclist;
  private ghosts = new Map<string, { c: Cyclist; label: THREE.Sprite; crank: number; lastD: number; movedAt: number; lean: Lean }>();
  private crank = 0;
  private shadowAt = new THREE.Vector3();
  private shadowRight = new THREE.Vector3();
  private shadowUp = new THREE.Vector3();
  /** How far into an aero tuck (eases in on fast descents while freewheeling). */
  private tuck = 0;
  /** Speed worked out from the distance shown (m/s, smoothed), and where it was last frame. */
  private speed = 0;
  private lastD: number | null = null;
  /** Shown position across the road, eased towards the snapshot's (which may only arrive 4× a second). */
  private lateral: number | null = null;
  private lean = new Lean();
  /** Which way the road went last frame, and how much of a turn round is left to show (1 to 0). */
  private lastRoad: number | null = null;
  private turnLeft = 0;
  private camPos: THREE.Vector3 | null = null;
  private camLook = new THREE.Vector3();
  private disposables: { dispose(): void }[] = [];

  private canvas: HTMLCanvasElement;
  private route: Route;
  private furniture: THREE.Object3D;
  private trees: THREE.Object3D;
  private scenery: SceneryMeshes | null = null;
  private barriers: Barriers | null = null;
  private mist: Mist | null = null;
  private quality: QualityGovernor;
  private dprCap = 2;
  private lastFrameAt = 0;
  private clock = 0;
  /** Frames counted since `fpsFrom`, for the frame rate shown and logged. */
  private fpsFrames = 0;
  private fpsFrom = 0;
  /** Frames a second over the last second or so. */
  fps = 0;
  /** Called when the quality governor picks another level, with the frame rate that made it. */
  onQuality?: (level: QualityLevel, fps: number) => void;

  constructor(canvas: HTMLCanvasElement, route: Route, opts: { look?: RiderLook; explored?: ExploredGrid | null } = {}) {
    this.canvas = canvas;
    this.route = route;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.autoClear = false; // frame() clears, then draws the backdrop and the world
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Neutral tone mapping rolls bright, saturated colours off gently instead of clipping them flat.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.hints = deviceHints(this.renderer);
    this.quality = new QualityGovernor(qualityPref(), this.hints);
    this.path = routePath(route);
    // A course in a connected world shows the whole world; any other route is a world of its own.
    const world = route.world === builtInWorld().id ? builtInWorld() : null;
    const roads = world ? worldRoads(world) : { lines: [routeLine(route, this.path)], mouths: [], giveWays: [], kerbArcs: [] };
    const lines = roads.lines;
    const seed = (world?.id ?? route.id).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
    this.ground = new Ground(lines, seed);
    this.ground.mouths = roads.mouths;
    const given = world ? worldScenery(world) : null;
    // A tarn lies in a hollow: its water a little below the lowest ground round its shore
    // (core places it, but only the 3D ground knows how the land lies there).
    const shoreLow = (t: { x: number; z: number; r: number }) => {
      let low = Infinity;
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * Math.PI * 2;
        low = Math.min(low, this.ground.height(t.x + Math.cos(a) * (t.r + 25), t.z + Math.sin(a) * (t.r + 25)).h);
      }
      return low;
    };
    const scenery = given ? { ...given, water: { ...given.water, tarns: given.water.tarns.map((t) => ({ ...t, level: shoreLow(t) - 1.5 })) } } : null;
    if (scenery) {
      const w = scenery.water;
      this.ground.shape = (x, z, h, roadDist) => carveForWater(w, x, z, h, roadDist);
      this.ground.wet = (x, z) => wet(w, x, z);
      this.ground.mud = (x, z) => bank(w, x, z);
      this.ground.sand = (x, z) => {
        const d = seaDepth(w, x, z);
        return d > -60 ? Math.min(1, (d + 60) / 30) : 0;
      };
    }

    // Sky and distant hills are a backdrop drawn first; the world is drawn over it, cut off where the fog has hidden it.
    this.scene.fog = new THREE.Fog('#cfe0ea', 350, 2600);
    this.hemi = new THREE.HemisphereLight('#dcecff', '#4d6b3a', 1.6);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_HALF;
    sc.right = sc.top = SHADOW_HALF;
    // The sun sits 150 m out; a tight depth range keeps the bias small in metres.
    sc.near = 50;
    sc.far = 260;
    this.backdrop.add(this.sunDisc());
    // Small depth bias (~2 cm) plus a normal offset: enough to stop acne on the ground, small
    // enough that shadows still meet the tyres and feet (a big bias left a gap at the wheels).
    this.sun.shadow.bias = -0.0001;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    // Beyond the modelled ground, a plain far field the fog fades into (under the sea, where there is one).
    let low = Infinity;
    for (const l of lines) for (let i = 0; i < l.ele.length; i++) low = Math.min(low, l.ele[i]!);
    if (scenery) low = Math.min(low, scenery.water.seaLevel - 6);
    const far = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), new THREE.MeshLambertMaterial({ color: '#5f9e4b' }));
    far.rotation.x = -Math.PI / 2;
    far.position.set((this.ground.minX + this.ground.maxX) / 2, low - 40, (this.ground.minZ + this.ground.maxZ) / 2);
    this.scene.add(far);
    // Hills round the horizon; over the sea (looking from the middle of the land) they fall away.
    const cx = (this.ground.minX + this.ground.maxX) / 2;
    const cz = (this.ground.minZ + this.ground.maxZ) / 2;
    const reach = Math.max(this.ground.maxX - this.ground.minX, this.ground.maxZ - this.ground.minZ) / 2 + 800;
    this.hillOpts = {
      baseY: low,
      seed,
      ...(scenery ? { seaward: (dx: number, dz: number) => seaDepth(scenery.water, cx + dx * reach, cz + dz * reach) > 0 } : {}),
    };
    this.hills = new THREE.Mesh(); // built by applySky
    this.applySky(skyLook(this.skyChoice));
    this.skyCheckedAt = performance.now();

    const roadLen = lines.reduce((a, l) => a + l.x.length * 10, 0);
    this.furniture = furniture(route, this.path);
    // Wild trees keep out of the orchards' rows (fruit trees, a 25 m grid of where they stand).
    const fruit = new Set<string>();
    for (const l of scenery?.landmarks ?? []) if (l.kind === 'fruit-tree') fruit.add(`${Math.floor(l.x / 25)},${Math.floor(l.z / 25)}`);
    const inOrchard = (x: number, z: number) => {
      const cx = Math.floor(x / 25);
      const cz = Math.floor(z / 25);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (fruit.has(`${cx + dx},${cz + dz}`)) return true;
      return false;
    };
    // Nor do they hide the bike shops.
    const shops = (scenery?.landmarks ?? []).filter((l) => l.kind === 'bike-shop');
    const noTrees = (x: number, z: number) => shops.some((l) => Math.hypot(l.x - x, l.z - z) < 32) || inOrchard(x, z);
    this.trees = trees(treeSpots(this.ground, roadLen, seed, scenery ? noTrees : undefined));
    // Finer ground round the bridge and the mill, so the river shows under the road.
    const patches: DetailPatch[] = [];
    const bridges: { x: number; z: number; r: number }[] = [];
    const br = scenery?.water.bridge;
    if (br) {
      const mill = scenery!.landmarks.find((l) => l.kind === 'mill');
      const xs = [br.x, mill?.x ?? br.x];
      const zs = [br.z, mill?.z ?? br.z];
      patches.push({ x0: Math.min(...xs) - 90, x1: Math.max(...xs) + 90, z0: Math.min(...zs) - 90, z1: Math.max(...zs) + 90 });
      bridges.push({ x: br.x, z: br.z, r: 17 });
    }
    // Finer ground where roads wind close together (the hairpins' slope) and round a tarn's shore.
    for (const r of world?.roads ?? []) {
      if (!r.hairpins?.length) continue;
      const xs = r.hairpins.map((p) => p.x);
      const zs = r.hairpins.map((p) => p.z);
      patches.push({ cell: 12, x0: Math.min(...xs) - 80, x1: Math.max(...xs) + 80, z0: Math.min(...zs) - 80, z1: Math.max(...zs) + 80 });
    }
    for (const t of scenery?.water.tarns ?? []) patches.push({ cell: 12, x0: t.x - t.r - 90, x1: t.x + t.r + 90, z0: t.z - t.r - 90, z1: t.z + t.r + 90 });
    this.scene.add(
      groundMesh(this.ground, lines, roads.mouths, patches),
      roadMeshes(lines, roads.mouths, roads.giveWays, roads.kerbArcs, bridges),
      this.trees,
      this.furniture,
    );
    if (world) {
      const g = this.ground;
      this.barriers = new Barriers(world, ROAD_W, (x, z) => g.surfaceAt(x, z));
      this.scene.add(junctions(world, g), this.barriers.group);
      if (opts.explored) {
        this.mist = new Mist(opts.explored);
        this.backdrop.add(this.mist.bank);
      }
    }
    {
      // Hedges and walls along the roads, after the ground mesh so they sit on its surface.
      const g = this.ground;
      const built = (scenery?.landmarks ?? []).filter((l) => ['house', 'church', 'mill', 'quay', 'lighthouse', 'barn', 'bike-shop'].includes(l.kind));
      /** Water, beaches, the bridge, and buildings within `buildingR` metres: nothing goes there. */
      const keepClear = (x: number, z: number, buildingR: number) =>
        !!g.wet?.(x, z) ||
        (g.sand?.(x, z) ?? 0) > 0 ||
        bridges.some((b) => (x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 30) ** 2) ||
        built.some((l) => (x - l.x) ** 2 + (z - l.z) ** 2 < buildingR * buildingR);
      const height = (x: number, z: number) => g.surfaceAt(x, z);
      const roadDist = (x: number, z: number) => g.roadDistance(x, z);
      this.boundaries = fieldBoundaries({
        lines: lines.filter((l) => !!l.marks),
        roadWidth: ROAD_W,
        seed,
        height,
        roadDist,
        skip: (x, z) => keepClear(x, z, 16),
      });
      this.scene.add(this.boundaries.group);
      // Sheep, cows and hay bales in the open fields beyond.
      this.fields = fieldLife({
        seed,
        roadLengthM: roadLen,
        roadPoint: (r) => g.roadPoint(r),
        height,
        roadDist,
        wooded: (x, z) => g.wooded(x, z),
        skip: (x, z) => keepClear(x, z, 25),
      });
      this.scene.add(this.fields.group);
      // A wind farm or two on the high ground, a flag at the top of the climb, birds overhead.
      const sites = turbineSites({
        seed,
        bounds: { minX: g.minX, maxX: g.maxX, minZ: g.minZ, maxZ: g.maxZ },
        height,
        roadDist: (x, z, r) => g.roadDistance(x, z, r),
        skip: (x, z) => keepClear(x, z, 120),
      });
      this.turbines = turbines(sites, height);
      this.scene.add(this.turbines.group);
      const top = summitSpot(lines, ROAD_W / 2 + 3, roadDist);
      if (top) {
        this.flag = summitFlag(top.x, height(top.x, top.z) - 0.2, top.z);
        this.scene.add(this.flag.group);
      }
      this.birds = new Birds(seed);
      this.scene.add(this.birds.group);
    }
    if (scenery) {
      const g = this.ground;
      this.scenery = sceneryMeshes(scenery, (x, z) => g.surfaceAt(x, z), { minX: g.minX, maxX: g.maxX }, ROAD_W);
      this.scene.add(this.scenery.group);
    }
    this.rider = makeCyclist(opts.look ?? { jersey: DEFAULT_JERSEY_COLOUR });
    this.scene.add(this.rider.group);
    this.applyQuality(this.quality.level);
  }

  /** Courses just ridden all the way round for the first time: the mist lifts off them. */
  coursesDone(ids: readonly string[]): void {
    const world = builtInWorld();
    for (const id of ids) this.mist?.courseDone(world, id);
  }

  /** Roads closed to the rider. */
  setLocked(roads: readonly string[]): void {
    this.barriers?.show(roads);
  }

  /** New clothes or bike parts, from a bike shop. */
  setLook(look: RiderLook): void {
    const old = this.rider;
    this.rider = makeCyclist(look);
    this.scene.add(this.rider.group);
    this.scene.remove(old.group);
    old.dispose();
  }

  /** Draw more or less: resolution, shadows, how much scenery, how far you can see. */
  private applyQuality(q: QualityLevel): void {
    const shadows = q.shadowMap > 0;
    if (this.sun.castShadow !== shadows || (shadows && this.sun.shadow.mapSize.x !== q.shadowMap)) {
      this.sun.castShadow = shadows;
      if (shadows) {
        this.sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
    }
    if (this.scenery) this.scenery.detail.forEach((g, i) => (g.visible = i <= q.detail));
    const total = (this.trees.userData.total as number) ?? 0;
    const share = q.detail === 2 ? 1 : q.detail === 1 ? 0.7 : 0.45;
    for (const c of this.trees.children) if (c instanceof THREE.InstancedMesh) c.count = Math.round(total * share);
    this.fogFar = q.fogFar;
    (this.scene.fog as THREE.Fog).far = q.fogFar * (this.look?.fogFarScale ?? 1);
    this.detailView = [350, 600, 900][q.detail] ?? 600;
    this.dprCap = q.maxDpr;
  }

  /** The quality level drawn now (for the HUD or debugging). */
  get qualityLevel(): QualityLevel {
    return this.quality.level;
  }

  /** Whether the level follows the frame rate (Auto) or was fixed in Settings. */
  get qualityAuto(): boolean {
    return this.quality.auto;
  }

  /** What the device said about itself, for the log. */
  readonly hints: DeviceHints;

  /** A new ride road in the same world (after a junction): move the roadside furniture, keep the rest. */
  setRoute(route: Route): void {
    this.route = route;
    this.path = routePath(route);
    this.scene.remove(this.furniture);
    disposeTree(this.furniture);
    this.furniture = furniture(route, this.path);
    this.scene.add(this.furniture);
  }

  /** The sun in the sky: a bright core in a soft glow, in the backdrop past the far hills (frame() keeps it in the sun's direction from the camera). */
  private sunDisc(): THREE.Sprite {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,253,240,1)');
    g.addColorStop(0.11, 'rgba(255,248,222,1)');
    g.addColorStop(0.14, 'rgba(255,240,200,0.55)');
    g.addColorStop(0.35, 'rgba(255,232,190,0.16)');
    g.addColorStop(1, 'rgba(255,232,190,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.SpriteMaterial({
      map: t,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.disposables.push(t, m);
    this.sunSprite = new THREE.Sprite(m);
    this.sunSprite.scale.setScalar(1500);
    this.sunSprite.renderOrder = -2;
    return this.sunSprite;
  }

  private skyTexture(l: SkyLook): THREE.Texture {
    const cv = document.createElement('canvas');
    cv.width = 2;
    cv.height = 256;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, l.skyTop);
    g.addColorStop(0.55, l.skyMid);
    g.addColorStop(1, l.horizon);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Time of day and weather: sun, light, sky, haze, the far hills' colouring, and rain. */
  private applySky(l: SkyLook, hills = true): void {
    this.look = l;
    sunDirection(l.sunElevDeg, l.sunAzDeg, this.sunDir);
    this.sun.color.set(l.sunColour);
    this.sun.intensity = l.sunIntensity;
    this.sun.shadow.intensity = l.shadow;
    this.hemi.color.set(l.hemiSky);
    this.hemi.groundColor.set(l.hemiGround);
    this.hemi.intensity = l.hemiIntensity;
    this.renderer.toneMappingExposure = l.exposure;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(l.horizon);
    fog.near = l.fogNear;
    fog.far = this.fogFar * l.fogFarScale;
    this.skyTex?.dispose();
    this.skyTex = this.skyTexture(l);
    this.backdrop.background = this.skyTex;
    const disc = this.sunSprite.material;
    disc.color.set(l.discColour);
    disc.opacity = l.disc;
    this.sunSprite.visible = l.disc > 0.01;
    this.sunSprite.scale.setScalar(1500 * l.discSize);
    // The hills fade into the haze colour and take light from the sun's side: rebuild them
    // (not every few seconds: the haze they meet changes slowly).
    if (hills) this.recolourHills(l);
    if (l.rain > 0 && !this.rain) {
      this.rain = new Rain();
      this.scene.add(this.rain.object);
    }
    if (this.rain) this.rain.amount = l.rain;
  }

  private recolourHills(l: SkyLook): void {
    this.hillsColouredAt = performance.now();
    this.backdrop.remove(this.hills);
    this.hills.geometry.dispose();
    (this.hills.material as THREE.Material | undefined)?.dispose?.();
    this.hills = distantHills({ ...this.hillOpts, horizon: l.horizon, sun: { x: this.sunDir.x, z: this.sunDir.z } });
    this.backdrop.add(this.hills);
  }

  /** Put a cyclist on the road at distance `d`, `side` metres right of centre. */
  private place(c: Cyclist, d: number, side: number, lean = 0, yaw = 0, steer = 0) {
    const p = pathPose(this.route, this.path, d);
    p.heading += yaw;
    const rx = -Math.sin(p.heading);
    const rz = Math.cos(p.heading);
    const grade = gradeAt(this.route, d, 8, 0) * Math.cos(yaw);
    c.group.position.set(p.x + rx * side, elevationAt(this.route, d) + LIFT, p.z + rz * side);
    c.group.rotation.set(lean, -p.heading - steer, Math.atan(grade));
    return p;
  }

  frame(f: ChaseFrame): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    // Frame time drives the quality: step down when frames come too slowly, back up with headroom.
    const now = performance.now();
    if (this.lastFrameAt) {
      const changed = this.quality.frame(now - this.lastFrameAt);
      if (changed) {
        this.applyQuality(changed);
        this.onQuality?.(changed, this.fps);
      }
    }
    this.fpsFrames++;
    if (!this.fpsFrom) this.fpsFrom = now;
    else if (now - this.fpsFrom >= 1000) {
      this.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsFrom));
      this.fpsFrames = 0;
      this.fpsFrom = now;
    }
    this.lastFrameAt = now;
    this.clock += f.dt;
    this.scenery?.update(this.clock);
    // Wind: a breeze, stronger under cloud and in rain.
    const wind = 1 + 0.6 * (1 - (this.look?.disc ?? 1)) + 0.5 * (this.look?.rain ?? 0);
    this.turbines.update(f.dt, wind);
    this.flag?.update(this.clock, wind);
    const dpr = Math.min(this.dprCap, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
    }

    // The rider keeps left of the centre line; ghosts pass on the right.
    // The bike faces +x with y up: pedalling forwards turns the crank clockwise seen from the right, so the angle falls.
    this.crank -= (f.riding ? f.cadenceRpm / 60 : 0) * Math.PI * 2 * f.dt;
    if (this.lastD != null && f.dt > 0) {
      const v = Math.abs(f.d - this.lastD) < 50 ? (f.d - this.lastD) / f.dt : this.speed; // a jump isn't speed
      this.speed += (v - this.speed) * (1 - Math.exp(-f.dt * 2));
    }
    this.lastD = f.d;
    // Freewheeling down a fast descent: tuck low into the drops.
    const tuckWanted = f.riding && !f.standing && f.cadenceRpm < 10 && this.speed > TUCK_SPEED_MS && gradeAt(this.route, f.d) < TUCK_GRADE ? 1 : 0;
    this.tuck += (tuckWanted - this.tuck) * (1 - Math.exp(-f.dt * 2.5));
    this.rider.pose(this.crank, f.standing, f.d, this.tuck);
    this.lateral = this.lateral == null ? f.lateralM : this.lateral + (f.lateralM - this.lateral) * (1 - Math.exp(-f.dt * 6));
    // Turned round: the road's direction flips at once, so swing the rider (and the camera with them)
    // round to it, across the road from the side they're on.
    const road = pathPose(this.route, this.path, f.d).heading;
    if (this.lastRoad != null && Math.cos(road - this.lastRoad) < -0.8) this.turnLeft = 1;
    this.lastRoad = road;
    this.turnLeft = Math.max(0, this.turnLeft - f.dt / TURN_ROUND_S);
    const turning = this.turnLeft > 0;
    const yaw = this.turnLeft * this.turnLeft * (3 - 2 * this.turnLeft) * Math.PI * (this.lateral > 0 ? 1 : -1);
    const lean = this.lean.update(this.route, this.path, f.d, this.lateral, f.dt, turning);
    const p = this.place(this.rider, f.d, this.lateral, lean, yaw, this.lean.steer);
    const pos = this.rider.group.position;
    this.mist?.rideTo(f.d, (d) => pathPose(this.route, this.path, d));

    if (this.route.world)
      for (const o of this.furniture.children) {
        const ahead = (o.userData.atD as number | undefined ?? f.d) - f.d;
        o.visible = ahead < POST_AHEAD_M && ahead > -POST_BEHIND_M;
      }

    const seen = new Set<string>();
    f.ghosts.forEach((g, i) => {
      seen.add(g.id);
      let e = this.ghosts.get(g.id);
      if (!e) {
        const c = makeCyclist({ jersey: GHOST_COLOURS[g.kind], ghost: true });
        const label = textSprite(g.label, GHOST_COLOURS[g.kind]);
        this.scene.add(c.group, label);
        e = { c, label, crank: 0, lastD: g.distanceM, movedAt: performance.now(), lean: new Lean() };
        this.ghosts.set(g.id, e);
      }
      const now = performance.now();
      if (g.distanceM !== e.lastD) {
        e.lastD = g.distanceM;
        e.movedAt = now;
      }
      if (f.riding && now - e.movedAt < 1000) e.crank -= (85 / 60) * Math.PI * 2 * f.dt;
      e.c.pose(e.crank, false, g.distanceM);
      const side = 0.4 + (i % 2) * 1.0;
      this.place(e.c, g.distanceM, side, e.lean.update(this.route, this.path, g.distanceM, side, f.dt));
      e.label.position.copy(e.c.group.position).y += 2.1 + (i % 2) * 0.5;
    });
    for (const [id, e] of this.ghosts)
      if (!seen.has(id)) {
        this.scene.remove(e.c.group, e.label);
        e.c.dispose();
        e.label.material.map?.dispose();
        e.label.material.dispose();
        this.ghosts.delete(id);
      }

    // Chase camera: behind and above, looking a little up the road.
    const fx = Math.cos(p.heading);
    const fz = Math.sin(p.heading);
    const want = new THREE.Vector3(pos.x - fx * 5.5, pos.y + 2.1, pos.z - fz * 5.5);
    const ground = this.ground.height(want.x, want.z).h;
    want.y = Math.max(want.y, ground + 1.5, elevationAt(this.route, f.d - 5.5) + 1.6);
    const ahead = pathPose(this.route, this.path, f.d + 12);
    const look = turning
      ? new THREE.Vector3(pos.x + fx * 12, pos.y + 1.3, pos.z + fz * 12)
      : new THREE.Vector3(ahead.x, elevationAt(this.route, f.d + 12) + 1.3, ahead.z);
    if (!this.camPos || this.camPos.distanceTo(want) > 60) {
      this.camPos = want.clone();
      this.camLook.copy(look);
    } else {
      const k = 1 - Math.exp(-f.dt * (turning ? 10 : 3.5)); // keep up round a turn, rather than cut through the rider
      this.camPos.lerp(want, k);
      this.camLook.lerp(look, 1 - Math.exp(-f.dt * (turning ? 10 : 5)));
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.hills.position.set(this.camPos.x, 0, this.camPos.z);
    this.mist?.update(this.camPos, this.scene.fog!.color, f.dt);
    this.boundaries.update(this.camPos.x, this.camPos.z, this.detailView);
    this.fields.update(this.camPos.x, this.camPos.z, this.detailView);
    this.fields.animate(f.dt);
    this.birds.update(f.dt, this.camPos, this.ahead.subVectors(this.camLook, this.camPos), (x, z) => this.ground.surfaceAt(x, z), this.look.rain);

    // The sun's shadow box follows the rider, centred a little ahead (where the view is), moved in
    // whole shadow-map texels across the light so shadow edges don't shimmer as it goes.
    {
      const fx = this.camLook.x - this.camPos.x;
      const fz = this.camLook.z - this.camPos.z;
      const fl = Math.hypot(fx, fz) || 1;
      const c = this.shadowAt.set(pos.x + (fx / fl) * SHADOW_AHEAD, pos.y, pos.z + (fz / fl) * SHADOW_AHEAD);
      const right = this.shadowRight.set(0, 1, 0).cross(this.sunDir).normalize();
      const up = this.shadowUp.copy(this.sunDir).cross(right).normalize();
      const texel = (2 * SHADOW_HALF) / Math.max(1, this.sun.shadow.mapSize.x);
      const snap = (axis: THREE.Vector3) => {
        const d = c.dot(axis);
        c.addScaledVector(axis, Math.round(d / texel) * texel - d);
      };
      snap(right);
      snap(up);
      this.sun.target.position.copy(c);
      this.sun.position.copy(c).addScaledVector(this.sunDir, 150);
    }
    this.sunSprite.position.copy(this.camPos).addScaledVector(this.sunDir, 8500);
    this.rain?.update(f.dt, this.camPos.x, this.camPos.y, this.camPos.z);
    // Auto follows the clock through the day (or the choice was changed in Settings).
    const nowMs = performance.now();
    if (nowMs - this.skyCheckedAt > SKY_RECHECK_MS) {
      this.skyCheckedAt = nowMs;
      const pref = skyPref();
      if (pref === 'auto' || pref !== this.skyChoice) {
        const changed = pref !== this.skyChoice;
        this.skyChoice = pref;
        this.applySky(skyLook(pref), changed || nowMs - this.hillsColouredAt > HILLS_RECOLOUR_MS);
      }
    }

    // Backdrop with a far reach, then the world on top, clipped just past the fog (beyond it is all haze).
    const cam = this.camera;
    cam.near = 10;
    cam.far = 9000;
    cam.updateProjectionMatrix();
    this.renderer.clear();
    this.renderer.render(this.backdrop, cam);
    cam.near = 0.3;
    cam.far = FOG_END;
    cam.updateProjectionMatrix();
    this.renderer.clearDepth();
    this.renderer.render(this.scene, cam);
  }

  dispose(): void {
    this.scenery?.dispose();
    this.mist?.dispose();
    this.skyTex?.dispose();
    this.rain?.dispose();
    this.turbines.dispose();
    this.flag?.dispose();
    this.birds.dispose();
    this.hills.geometry.dispose();
    disposeTree(this.scene);
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}
