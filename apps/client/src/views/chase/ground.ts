/**
 * The ground under the 3D view: its shape (hills, valleys, the sea) from the world, and the mesh,
 * sunk under the roads so they never float or dig in.
 */
import * as THREE from 'three';
import { seededRandom } from '@wattska/core';
import { Country } from './country.ts';
import type { Grain } from './grain.ts';
import { inMouth, type JunctionMouth, ROAD_W, type RoadLine } from './roads.ts';

/** The ground stays at least this far below the road's centre-line height. */
const CLEAR = 0.1;
const CELL = 100;

const SAND = new THREE.Color('#d9c89a');
const MUD = new THREE.Color('#7d7454');
/** Above this height (m) the ground turns to moor, and trees thin out up to the treeline. */
export const MOOR_FROM = 360;

const MOOR = ['#8f7f4e', '#7d6670', '#97935a', '#86724a'].map((c) => new THREE.Color(c));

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

  /** What the country is like from place to place. */
  country = new Country();

  /** Woods here (trees grow thickly), open fields elsewhere: the same noise as the hills. */
  wooded(x: number, z: number): boolean {
    return this.hills(x, z) - 12 >= -10 - this.country.woods(x, z);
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

export function groundMesh(g: Ground, lines: RoadLine[], mouths: JunctionMouth[] = [], patches: DetailPatch[] = [], grain?: Grain): THREE.Mesh {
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
    g.country.grass(c, x, z, h);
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
  if (grain?.smooth) {
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    grain.apply(mat, 'grass');
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }
  // Flat colour per face: a non-indexed copy takes each face's first vertex colour.
  const flat = geo.toNonIndexed();
  const fc = flat.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < fc.count; i += 3) {
    fc.setXYZ(i + 1, fc.getX(i), fc.getY(i), fc.getZ(i));
    fc.setXYZ(i + 2, fc.getX(i), fc.getY(i), fc.getZ(i));
  }
  flat.computeVertexNormals();
  geo.dispose();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  grain?.apply(mat, 'grass');
  const mesh = new THREE.Mesh(flat, mat);
  mesh.receiveShadow = true;
  return mesh;
}
