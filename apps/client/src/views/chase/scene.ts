/**
 * View B: a low-poly 3D world around the route, seen from a chase camera
 * behind the rider. Loaded on demand (it pulls in Three.js), built once per
 * route, then `frame()` is called every animation frame.
 */
import * as THREE from 'three';
import {
  builtInWorld,
  elevationAt,
  exits,
  findClimbs,
  junctionCurves,
  pathPose,
  routePath,
  seededRandom,
  type GhostState,
  type Route,
  type RoutePath,
  type World,
} from '@neutron/core';

export const ROAD_W = 6;
/** The road sits this far above the ground under it so the two never fight. */
export const LIFT = 0.25;
/** The ground stays at least this far below the road's centre-line height. */
const CLEAR = 0.1;
const CELL = 100;

export const RIDER_COLOUR = '#f0b429';
export const GHOST_COLOURS: Record<GhostState['kind'], string> = { pr: '#bc8cff', self: '#58a6ff', bot: '#9aa4ae' };

const SKY_TOP = '#5b93c9';
const HORIZON = '#cfe0ea';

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

/** A road's centre line on the ground with its height: the ride's route, or one road of a world. */
export interface RoadLine {
  x: ArrayLike<number>;
  z: ArrayLike<number>;
  ele: ArrayLike<number>;
  loop: boolean;
  /** Edge lines and centre dashes (not on the curves through junctions). */
  marked?: boolean;
}

export function routeLine(route: Route, path: RoutePath): RoadLine {
  return { x: path.x, z: path.z, ele: route.points.map((p) => p.ele), loop: route.loop };
}

export function worldLines(world: World): RoadLine[] {
  const line = (pts: { x: number; z: number; ele: number }[], marked: boolean): RoadLine => ({
    x: pts.map((p) => p.x),
    z: pts.map((p) => p.z),
    ele: pts.map((p) => p.ele),
    loop: false,
    marked,
  });
  // The roads, then a curved strip for every way through every junction (rounded corners).
  return [...world.roads.map((r) => line(r.pts, true)), ...junctionCurves(world).map((c) => line(c, false))];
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

  height(x: number, z: number): { h: number; dist: number } {
    const far = this.general(x, z) + this.hills(x, z);
    const near = this.nearest(x, z);
    if (!near) return { h: far, dist: Infinity };
    const t = smoothstep(ROAD_W / 2 + 3, 260, near.dist);
    return { h: near.ele - 0.3 + (far - near.ele + 0.3) * t, dist: near.dist };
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
function sinkUnderRoad(pos: Float32Array, idx: number[], lines: RoadLine[]): void {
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

export function groundMesh(g: Ground, lines: RoadLine[]): THREE.Mesh {
  const extent = Math.max(g.maxX - g.minX, g.maxZ - g.minZ);
  const step = Math.max(18, Math.min(60, extent / 280));
  const nx = Math.ceil((g.maxX - g.minX) / step) + 1;
  const nz = Math.ceil((g.maxZ - g.minZ) / step) + 1;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const c = new THREE.Color();
  const grass = [new THREE.Color('#5f9e4b'), new THREE.Color('#6fae55'), new THREE.Color('#4f8a3f'), new THREE.Color('#86b75a')];
  const verge = new THREE.Color('#9cbf6b');
  const rock = new THREE.Color('#8d8a7e');
  const rnd = seededRandom(7);
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      // A little jitter breaks the grid up, for the faceted low-poly look.
      const jx = ix > 0 && ix < nx - 1 ? (rnd() - 0.5) * step * 0.5 : 0;
      const jz = iz > 0 && iz < nz - 1 ? (rnd() - 0.5) * step * 0.5 : 0;
      const x = g.minX + ix * step + jx;
      const z = g.minZ + iz * step + jz;
      const { h, dist } = g.height(x, z);
      const i = (iz * nx + ix) * 3;
      pos[i] = x;
      pos[i + 1] = h;
      pos[i + 2] = z;
      c.copy(grass[Math.floor(rnd() * grass.length)]!);
      if (dist < 14) c.lerp(verge, 0.5);
      const high = g.hills(x, z);
      if (high > 55) c.lerp(rock, Math.min(1, (high - 55) / 20));
      col[i] = c.r;
      col[i + 1] = c.g;
      col[i + 2] = c.b;
    }
  const idx: number[] = [];
  for (let iz = 0; iz < nz - 1; iz++)
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const d = a + nx;
      const e = d + 1;
      // Alternate the diagonal for a less regular mesh.
      if ((ix + iz) % 2) idx.push(a, d, b, b, d, e);
      else idx.push(a, d, e, a, e, b);
    }
  sinkUnderRoad(pos, idx, lines);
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
function verges(l: RoadLine): THREE.BufferGeometry {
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

function roadMeshes(lines: RoadLine[]): THREE.Object3D {
  const group = new THREE.Group();
  const bankM = new THREE.MeshLambertMaterial({ color: '#8fb862', side: THREE.DoubleSide });
  const asphaltM = new THREE.MeshLambertMaterial({ color: '#4a4f57', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const white = new THREE.MeshBasicMaterial({ color: '#e8e8e8', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const dashes = new THREE.MeshBasicMaterial({ color: '#f0f0f0', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const l of lines) {
    const bank = new THREE.Mesh(verges(l), bankM);
    bank.receiveShadow = true;
    const asphalt = new THREE.Mesh(roadStrip(l, ROAD_W, 0, LIFT), asphaltM);
    asphalt.receiveShadow = true;
    group.add(bank, asphalt);
    if (l.marked === false) continue;
    for (const off of [-(ROAD_W / 2 - 0.3), ROAD_W / 2 - 0.3]) group.add(new THREE.Mesh(roadStrip(l, 0.15, off, LIFT + 0.01), white));
    group.add(new THREE.Mesh(roadStrip(l, 0.14, 0, LIFT + 0.01, 2), dashes));
  }
  return group;
}

/** Where roads meet: a disc of asphalt over the joins, and a signpost naming the place and the roads out. */
function junctions(world: World, g: Ground): THREE.Object3D {
  const group = new THREE.Group();
  const asphaltM = new THREE.MeshLambertMaterial({ color: '#4a4f57', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const postMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
  for (const n of world.nodes) {
    const ways = exits(world, n.id);
    if (ways.length < 2) continue;
    const pad = new THREE.Mesh(new THREE.CircleGeometry(ROAD_W * 0.8, 20), asphaltM);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(n.x, n.ele + LIFT + 0.005, n.z);
    pad.receiveShadow = true;
    group.add(pad);
    if (ways.length < 3) continue;
    // The signpost stands off the corner between two roads, clear of all of them.
    let best = { x: n.x + 8, z: n.z + 8, gap: -1 };
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = n.x + Math.cos(a) * 9;
      const z = n.z + Math.sin(a) * 9;
      const gap = g.nearest(x, z, 40)?.dist ?? 40;
      if (gap > best.gap) best = { x, z, gap };
    }
    const y = g.surface?.(best.x, best.z) ?? n.ele;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.2, 0.14), postMat);
    post.position.set(best.x, y + 1.6, best.z);
    post.castShadow = true;
    const label = textSprite(n.name ?? n.id, '#0d1117', '#f5f5f5');
    label.position.set(best.x, y + 3.6, best.z);
    const roads = ways.map((w) => world.roads.find((r) => r.id === w.road)!.name).join(' · ');
    const sub = textSprite(roads, '#f5f5f5', 'rgba(35,95,55,0.9)');
    sub.scale.multiplyScalar(0.7);
    sub.position.set(best.x, y + 2.9, best.z);
    group.add(post, label, sub);
  }
  return group;
}

function trees(g: Ground, lengthM: number, seed: number): THREE.Object3D {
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
    const forest = g.hills(x, z) - 12;
    if (forest < -10 && rnd() > 0.25) continue;
    const { h, dist } = g.height(x, z);
    if (dist < ROAD_W / 2 + 5) continue;
    spots.push({ x, y: g.surface?.(x, z) ?? h, z, s: 0.7 + rnd() * 0.9, c: rnd() });
  }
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
  arch(0);
  // A ride road in a world has no finish: its end is just as far as it's planned.
  if (!route.loop && !route.world) arch(route.lengthM);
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
    group.add(pole, flag, label);
  }
  return group;
}

/** Free the geometry, materials and textures under an object. */
function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && m.geometry !== BAR) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (x as THREE.MeshBasicMaterial).map?.dispose();
      x.dispose();
    }
  });
}

// ------------------------------------------------------------------ cyclist

/** A unit-length box along +x, stretched between two points each frame. */
const BAR = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0);

interface Cyclist {
  group: THREE.Group;
  pose(crank: number, standing: boolean): void;
  dispose(): void;
}

function makeCyclist(colour: string, ghost: boolean): Cyclist {
  const group = new THREE.Group();
  group.rotation.order = 'YZX';
  const mats: THREE.Material[] = [];
  const mat = (c: string) => {
    const m = new THREE.MeshLambertMaterial({ color: c, flatShading: true, transparent: ghost, opacity: ghost ? 0.5 : 1, depthWrite: !ghost });
    mats.push(m);
    return m;
  };
  const frameM = mat(colour);
  const tyreM = mat(ghost ? colour : '#1b1f24');
  const bodyM = mat(colour);
  const skinM = mat(ghost ? colour : '#e8c4a0');
  const helmetM = mat(ghost ? colour : '#f5f5f5');
  const legM = mat(ghost ? colour : '#22272e');

  const bar = (m: THREE.Material, t: number) => {
    const b = new THREE.Mesh(BAR, m);
    b.scale.set(1, t, t);
    // Only the torso is thick enough to cast a clean shadow: thin legs and tubes came out as
    // dark lines flickering on the road under the rider as the legs went round.
    b.castShadow = !ghost && t >= 0.15;
    group.add(b);
    return (a: THREE.Vector3Like, c: THREE.Vector3Like) => {
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const dz = c.z - a.z;
      const len = Math.hypot(dx, dy, dz);
      b.position.set(a.x, a.y, a.z);
      b.scale.x = len;
      b.rotation.set(0, Math.atan2(-dz, dx), Math.atan2(dy, Math.hypot(dx, dz)), 'YZX');
    };
  };
  const R = 0.34;
  const wheelGeo = new THREE.TorusGeometry(R, 0.035, 5, 14);
  for (const x of [-0.5, 0.5]) {
    const w = new THREE.Mesh(wheelGeo, tyreM);
    w.position.set(x, R, 0);
    w.castShadow = !ghost;
    group.add(w);
  }
  const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
  const rear = V(-0.5, R);
  const front = V(0.5, R);
  const bb = V(-0.03, 0.3);
  const seat = V(-0.2, 0.88);
  const head = V(0.42, 0.86);
  bar(frameM, 0.035)(rear, bb);
  bar(frameM, 0.035)(bb, seat);
  bar(frameM, 0.035)(rear, seat);
  bar(frameM, 0.035)(bb, head);
  bar(frameM, 0.035)(seat, head);
  bar(frameM, 0.03)(head, front);
  const torso = bar(bodyM, 0.2);
  const armL = bar(skinM, 0.06);
  const armR = bar(skinM, 0.06);
  const thighs = [bar(legM, 0.11), bar(legM, 0.11)];
  const shins = [bar(legM, 0.08), bar(legM, 0.08)];
  // No crank arms: seen from the chase cam behind, a thin arm turning under the foot read as a line
  // flickering below the rider. A chainring and shoes on the pedals show the drive instead.
  const ringGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.02, 14).rotateX(Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, tyreM);
  ring.position.set(bb.x, bb.y, 0.07);
  group.add(ring);
  const shoeGeo = new THREE.BoxGeometry(0.2, 0.06, 0.08);
  const shoes = [0, 1].map(() => {
    const m = new THREE.Mesh(shoeGeo, legM);
    group.add(m);
    return m;
  });
  const helmet = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 0), helmetM);
  helmet.castShadow = !ghost;
  group.add(helmet);

  const pose = (crank: number, standing: boolean) => {
    const hip = standing ? V(0.02, 1.08) : V(-0.2, 0.97);
    const shoulder = standing ? V(0.42, 1.38) : V(0.28, 1.3);
    torso(hip, shoulder);
    helmet.position.set(shoulder.x + 0.12, shoulder.y + 0.18, 0);
    armL(V(shoulder.x, shoulder.y, -0.17), V(head.x + 0.02, head.y + 0.05, -0.2));
    armR(V(shoulder.x, shoulder.y, 0.17), V(head.x + 0.02, head.y + 0.05, 0.2));
    for (let s = 0; s < 2; s++) {
      const a = crank + s * Math.PI;
      const z = s ? 0.12 : -0.12;
      const pedal = V(bb.x + Math.cos(a) * 0.17, bb.y + Math.sin(a) * 0.17, z);
      shoes[s]!.position.set(pedal.x + 0.04, pedal.y - 0.02, z);
      // Two-bone IK in the bike's side plane, knee forward.
      const h = V(hip.x, hip.y, z);
      const dx = pedal.x - h.x;
      const dy = pedal.y - h.y;
      const L = 0.47;
      const dist = Math.min(L * 2 - 0.01, Math.hypot(dx, dy));
      const ang = Math.atan2(dy, dx);
      const k = Math.acos(dist / (2 * L));
      const knee = V(h.x + Math.cos(ang + k) * L, h.y + Math.sin(ang + k) * L, z);
      thighs[s]!(h, knee);
      shins[s]!(knee, pedal);
    }
  };
  pose(0, false);
  return {
    group,
    pose,
    dispose: () => {
      wheelGeo.dispose();
      ringGeo.dispose();
      shoeGeo.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

// ------------------------------------------------------------------ the scene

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
  private camera = new THREE.PerspectiveCamera(62, 1, 0.3, 6000);
  private sun: THREE.DirectionalLight;
  private path: RoutePath;
  private ground: Ground;
  private rider: Cyclist;
  private ghosts = new Map<string, { c: Cyclist; label: THREE.Sprite; crank: number; lastD: number; movedAt: number }>();
  private crank = 0;
  /** Shown position across the road, eased towards the snapshot's (which may only arrive 4× a second). */
  private lateral: number | null = null;
  private camPos: THREE.Vector3 | null = null;
  private camLook = new THREE.Vector3();
  private disposables: { dispose(): void }[] = [];

  private canvas: HTMLCanvasElement;
  private route: Route;
  private furniture: THREE.Object3D;

  constructor(canvas: HTMLCanvasElement, route: Route) {
    this.canvas = canvas;
    this.route = route;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.path = routePath(route);
    // A course in a connected world shows the whole world; any other route is a world of its own.
    const world = route.world === builtInWorld().id ? builtInWorld() : null;
    const lines = world ? worldLines(world) : [routeLine(route, this.path)];
    const seed = (world?.id ?? route.id).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
    this.ground = new Ground(lines, seed);

    this.scene.background = this.skyTexture();
    this.scene.fog = new THREE.Fog(HORIZON, 350, 2600);
    this.scene.add(new THREE.HemisphereLight('#dcecff', '#4d6b3a', 1.6));
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -45;
    sc.right = sc.top = 45;
    sc.near = 1;
    sc.far = 400;
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.sun, this.sun.target);

    // Beyond the modelled ground, a plain far field the fog fades into.
    let low = Infinity;
    for (const l of lines) for (let i = 0; i < l.ele.length; i++) low = Math.min(low, l.ele[i]!);
    const far = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), new THREE.MeshLambertMaterial({ color: '#5f9e4b' }));
    far.rotation.x = -Math.PI / 2;
    far.position.set((this.ground.minX + this.ground.maxX) / 2, low - 40, (this.ground.minZ + this.ground.maxZ) / 2);
    this.scene.add(far);

    const roadLen = lines.reduce((a, l) => a + l.x.length * 10, 0);
    this.furniture = furniture(route, this.path);
    this.scene.add(groundMesh(this.ground, lines), roadMeshes(lines), trees(this.ground, roadLen, seed), this.furniture);
    if (world) this.scene.add(junctions(world, this.ground));
    this.rider = makeCyclist(RIDER_COLOUR, false);
    this.scene.add(this.rider.group);
  }

  /** A new ride road in the same world (after a junction): move the roadside furniture, keep the rest. */
  setRoute(route: Route): void {
    this.route = route;
    this.path = routePath(route);
    this.scene.remove(this.furniture);
    disposeTree(this.furniture);
    this.furniture = furniture(route, this.path);
    this.scene.add(this.furniture);
  }

  private skyTexture(): THREE.Texture {
    const cv = document.createElement('canvas');
    cv.width = 2;
    cv.height = 256;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, SKY_TOP);
    g.addColorStop(0.55, '#9cc3e4');
    g.addColorStop(1, HORIZON);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(t);
    return t;
  }

  /** Put a cyclist on the road at distance `d`, `side` metres right of centre. */
  private place(c: Cyclist, d: number, side: number) {
    const p = pathPose(this.route, this.path, d);
    const rx = -Math.sin(p.heading);
    const rz = Math.cos(p.heading);
    const grade = (elevationAt(this.route, d + 4) - elevationAt(this.route, d - 4)) / 8;
    c.group.position.set(p.x + rx * side, elevationAt(this.route, d) + LIFT, p.z + rz * side);
    c.group.rotation.set(0, -p.heading, Math.atan(grade));
    return p;
  }

  frame(f: ChaseFrame): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    // Phones have dense screens and small GPUs: 1.5× looks the same and costs half as much.
    const dpr = Math.min(matchMedia('(pointer: coarse)').matches ? 1.5 : 2, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
    }

    // The rider keeps left of the centre line; ghosts pass on the right.
    this.crank += (f.riding ? f.cadenceRpm / 60 : 0) * Math.PI * 2 * f.dt;
    this.rider.pose(this.crank, f.standing);
    this.lateral = this.lateral == null ? f.lateralM : this.lateral + (f.lateralM - this.lateral) * (1 - Math.exp(-f.dt * 6));
    const p = this.place(this.rider, f.d, this.lateral);
    const pos = this.rider.group.position;

    const seen = new Set<string>();
    f.ghosts.forEach((g, i) => {
      seen.add(g.id);
      let e = this.ghosts.get(g.id);
      if (!e) {
        const c = makeCyclist(GHOST_COLOURS[g.kind], true);
        const label = textSprite(g.label, GHOST_COLOURS[g.kind]);
        this.scene.add(c.group, label);
        e = { c, label, crank: 0, lastD: g.distanceM, movedAt: performance.now() };
        this.ghosts.set(g.id, e);
      }
      const now = performance.now();
      if (g.distanceM !== e.lastD) {
        e.lastD = g.distanceM;
        e.movedAt = now;
      }
      if (f.riding && now - e.movedAt < 1000) e.crank += (85 / 60) * Math.PI * 2 * f.dt;
      e.c.pose(e.crank, false);
      this.place(e.c, g.distanceM, 0.4 + (i % 2) * 1.0);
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
    const look = new THREE.Vector3(ahead.x, elevationAt(this.route, f.d + 12) + 1.3, ahead.z);
    if (!this.camPos || this.camPos.distanceTo(want) > 60) {
      this.camPos = want.clone();
      this.camLook.copy(look);
    } else {
      const k = 1 - Math.exp(-f.dt * 3.5);
      this.camPos.lerp(want, k);
      this.camLook.lerp(look, 1 - Math.exp(-f.dt * 5));
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    // The sun's shadow box follows the rider.
    this.sun.position.set(pos.x - 60, pos.y + 110, pos.z - 35);
    this.sun.target.position.copy(pos);

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    disposeTree(this.scene);
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}
