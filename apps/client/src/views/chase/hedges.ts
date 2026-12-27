/**
 * Field boundaries along the roads: hedgerows in the lowlands, dry-stone walls up
 * high, with open stretches and gateways between. Pieces follow the road a couple
 * of metres beyond the verge, one per road segment, and are instanced by 400 m
 * block so only blocks near the camera are drawn (the distance drops with the
 * quality level).
 */
import * as THREE from 'three';
import type { Country } from './country.ts';
import { xorshift } from './random.ts';
import { InstanceBlocks, type Kind } from './blocks.ts';
import { rising, shadeByHeight } from './shade.ts';
import type { RoadLine } from './scene.ts';

/** Finer hedges and walls to use in place of the plain ones. */
export interface FineBoundaries {
  /** What a piece of hedge is made of, given the plain one's shape. */
  hedge(solid: THREE.BufferGeometry): Kind[];
  wall(): THREE.Material;
}

export interface BoundaryOptions {
  fine?: FineBoundaries;
  lines: RoadLine[];
  roadWidth: number;
  seed: number;
  /** Ground height at (x, z). */
  height(x: number, z: number): number;
  /** What the country is like from place to place. */
  country?: Country;
  /** Distance to the nearest road centre line. */
  roadDist(x: number, z: number): number;
  /** Ground to keep clear: water, bridges, buildings, beaches. */
  skip(x: number, z: number): boolean;
  /** Told where each unbroken run goes, to shade the ground along it. */
  onRun?(pts: { x: number; z: number }[], wall: boolean): void;
}

export interface Boundaries {
  group: THREE.Group;
  /** Show only blocks within `viewM` of the camera. */
  update(camX: number, camZ: number, viewM: number): void;
  /** Pieces of hedge and wall placed (for the log). */
  counts: { hedge: number; wall: number };
}

/** Above this (m) boundaries are stone walls. */
const UPLAND = 110;
/** Shortest run worth drawing, in pieces (about 10 m each). */
const MIN_RUN = 3;

const HEDGE = ['#3c6a30', '#47773a', '#35602b', '#4f7d34', '#3f6f3a'].map((c) => new THREE.Color(c));
const STONE = ['#8f8b80', '#9c988b', '#827f75', '#a29d90'].map((c) => new THREE.Color(c));

/**
 * A unit run along +x (0..1), 1 wide across z, 1 high, with a lumpy top (`lump`)
 * and a top `top` as wide as the foot. Stretched per piece.
 */
function run(lump: number, top: number, n: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  // Columns of 4 vertices: foot left, top left, top right, foot right.
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const y = 1 + (i === 0 || i === n ? -lump * 0.5 : lump * (Math.sin(i * 2.3) * 0.5 + Math.sin(i * 5.1) * 0.5));
    pos.push(u, 0, -0.5, u, y, -top / 2, u, y, top / 2, u, 0, 0.5);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 4;
    const b = a + 4;
    for (let k = 0; k < 3; k++) idx.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);
  }
  // End caps, so gaps show a face.
  const last = n * 4;
  idx.push(0, 2, 1, 0, 3, 2, last, last + 1, last + 2, last, last + 2, last + 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** One piece of hedge or wall: where it goes, its colour, and its middle (for culling). */
type Piece = { m: THREE.Matrix4; c: THREE.Color; wall: boolean; x: number; z: number; a: { x: number; z: number }; b: { x: number; z: number } };

export function fieldBoundaries(o: BoundaryOptions): Boundaries {
  const rand = xorshift(o.seed ^ 0x4ed6e);
  const hedgeGeo = shadeByHeight(run(0.22, 0.75, 7), rising(0.5, 1.12, 1));
  const wallGeo = shadeByHeight(run(0.05, 0.6, 5), rising(0.6, 1.06, 1));
  const counts = { hedge: 0, wall: 0 };

  const euler = new THREE.Euler(0, 0, 0, 'YZX');
  const q = new THREE.Quaternion();
  const off = o.roadWidth / 2 + 2.4;

  // Double-sided: the pieces are thin shells, and flat shading lights them the same either way.
  const plain = () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const hedgeKinds = o.fine?.hedge(hedgeGeo) ?? [{ geo: hedgeGeo, mat: plain() }];
  const blocks = new InstanceBlocks([{ geo: wallGeo, mat: o.fine?.wall() ?? plain() }, ...hedgeKinds]);
  const place = (p: Piece) => {
    if (p.wall) blocks.add(0, p.m, p.c, p.x, p.z);
    else hedgeKinds.forEach((_, k) => blocks.add(k + 1, p.m, p.c, p.x, p.z));
    counts[p.wall ? 'wall' : 'hedge']++;
  };

  for (const l of o.lines) {
    // Junction curves have no banks: they sit inside a junction, no boundary there.
    if (l.banks === false) continue;
    const n = l.x.length;
    if (n < 2) continue;
    const segs = l.loop ? n : n - 1;
    const [trimA, trimB] = l.trimRoad ?? [0, 0];
    // Normals at each point: across the road, averaged over the segments either side.
    const nx = new Float64Array(n);
    const nz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = l.loop ? (i - 1 + n) % n : Math.max(0, i - 1);
      const b = l.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
      const dx = l.x[b]! - l.x[a]!;
      const dz = l.z[b]! - l.z[a]!;
      const len = Math.hypot(dx, dz) || 1;
      nx[i] = -dz / len;
      nz[i] = dx / len;
    }
    let total = 0;
    for (let i = 0; i < segs; i++) total += Math.hypot(l.x[(i + 1) % n]! - l.x[i]!, l.z[(i + 1) % n]! - l.z[i]!);

    for (const side of [-1, 1]) {
      let along = 0;
      // Pieces in a row; a run shorter than MIN_RUN pieces (a stub between houses or gates) is dropped.
      let runPieces: Piece[] = [];
      const flush = () => {
        if (runPieces.length >= MIN_RUN) {
          for (const p of runPieces) place(p);
          o.onRun?.([runPieces[0]!.a, ...runPieces.map((p) => p.b)], runPieces[0]!.wall);
        }
        runPieces = [];
      };
      // Stretches: open, or a hedge or wall (by height), and how far each runs.
      let open = true;
      let left = 0;
      const extra = rand() * 1.2;
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % n;
        const segLen = Math.hypot(l.x[j]! - l.x[i]!, l.z[j]! - l.z[i]!);
        const at = along;
        along += segLen;
        if (at < trimA + 12 || along > total - trimB - 12) {
          flush();
          continue;
        }
        if (left <= 0) {
          left = 80 + rand() * 260;
          open = rand() < 0.22;
        }
        left -= segLen;
        if (open || rand() < 0.05) {
          flush(); // an open stretch, or a gateway now and then
          continue;
        }
        const d = off + extra;
        const ax = l.x[i]! + nx[i]! * d * side;
        const az = l.z[i]! + nz[i]! * d * side;
        const bx = l.x[j]! + nx[j]! * d * side;
        const bz = l.z[j]! + nz[j]! * d * side;
        const mx = (ax + bx) / 2;
        const mz = (az + bz) / 2;
        // Another road close by (a junction, a road alongside), or ground to keep clear.
        if (o.roadDist(mx, mz) < d - 1 || o.roadDist(ax, az) < d - 1.5 || o.roadDist(bx, bz) < d - 1.5) {
          flush();
          continue;
        }
        if (o.skip(mx, mz) || o.skip(ax, az) || o.skip(bx, bz)) {
          flush();
          continue;
        }
        const ay = o.height(ax, az);
        const by = o.height(bx, bz);
        if (Math.abs(ay - by) > 4) {
          flush();
          continue;
        }
        const wall = (ay + by) / 2 > UPLAND;
        const len = Math.hypot(bx - ax, bz - az);
        euler.set(0, Math.atan2(-(bz - az), bx - ax), Math.atan2(by - ay, len));
        q.setFromEuler(euler);
        const h = wall ? 0.9 + rand() * 0.25 : 1.1 + rand() * 0.5;
        const w = wall ? 0.6 : 0.95 + rand() * 0.3;
        const m = new THREE.Matrix4().compose(new THREE.Vector3(ax, ay - 0.15, az), q, new THREE.Vector3(len + 0.35, h, w));
        const pal = wall ? STONE : HEDGE;
        const c = pal[Math.floor(rand() * pal.length)]!.clone();
        if (!wall && o.country) c.lerp(o.country.grass(c.clone(), mx, mz, ay), 0.5);
        c.multiplyScalar(0.92 + rand() * 0.16);
        runPieces.push({ m, c, wall, x: mx, z: mz, a: { x: ax, z: az }, b: { x: bx, z: bz } });
      }
      flush();
    }
  }

  blocks.build();
  return {
    group: blocks.group,
    counts,
    update: (camX, camZ, viewM) => blocks.update(camX, camZ, viewM),
  };
}
