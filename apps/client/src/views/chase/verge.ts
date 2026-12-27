/**
 * What grows and lies along the road's edge, close to the camera: grass tufts, wildflowers and
 * grit. Planted a short stretch of road at a time as the camera comes near and taken up again
 * behind it, the same each time. Swayed by the wind and shrunk away at the edge of its range in
 * the shader, so nothing pops in.
 */
import * as THREE from 'three';
import type { Country } from './country.ts';
import type { QualityLevel } from './quality.ts';
import { addMist } from './mist.ts';
import { xorshift } from './random.ts';
import { LIFT, ROAD_W, type RoadLine } from './roads.ts';
import { WIND_DIR } from './turbines.ts';

/** Road pieces (about 10 m each) planted together. */
const PIECES = 2;
const HALF = ROAD_W / 2;
/** Grass starts this far from the centre line and has thinned out by the second (m). */
const GRASS_FROM = HALF + 0.15;
const GRASS_TO = HALF + 9;
/** Grit lies in this band, from the tarmac's edge out. */
const GRIT_FROM = HALF - 0.1;
const GRIT_TO = HALF + 0.5;

export interface VergeLevel {
  /** How far off things are still drawn (m), and how many are planted per stretch. */
  range: number;
  grass: number;
  flowers: number;
  grit: number;
}

/** What a quality level affords; null for none. */
export function vergeLevel(detail: QualityLevel['detail']): VergeLevel | null {
  if (detail === 3) return { range: 60, grass: 420, flowers: 34, grit: 60 };
  if (detail === 2) return { range: 45, grass: 260, flowers: 22, grit: 36 };
  return null;
}

export interface Plant {
  kind: 'grass' | 'flower' | 'grit';
  x: number;
  y: number;
  z: number;
  yaw: number;
  size: number;
  colour: THREE.Color;
}

export interface VergeOptions {
  lines: RoadLine[];
  seed: number;
  /** Ground height at (x, z). */
  height(x: number, z: number): number;
  /** On a junction's filled corner. */
  paved(x: number, z: number): boolean;
  /** Nothing grows here: water, beaches, the bridge, buildings. */
  skip(x: number, z: number): boolean;
  /** What the grass is like from place to place. */
  country?: Country;
  /** The height the moor starts at (m). */
  moorFrom: number;
}

const colours = (...c: string[]) => c.map((x) => new THREE.Color(x));
const GRASS = colours('#6c9c48', '#7fae55', '#92bb60', '#9fb864', '#648f42');
const MOOR_GRASS = colours('#a39a5c', '#948a4e', '#b0a566', '#85804a');
const FLOWERS = colours('#f4f1e4', '#f4f1e4', '#f0cf3c', '#e9b92e', '#c9576a', '#7f8fd6');
const HEATHER = colours('#9a6a9c', '#85568a', '#ac7fa8');
const GRIT = colours('#77756f', '#8f8b82', '#5f5e5a', '#9a8f7c');

/** A piece of road centre line. */
interface Piece {
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
}

const fromPiece = (p: Piece, x: number, z: number) => {
  const dx = p.bx - p.ax;
  const dz = p.bz - p.az;
  const t = Math.max(0, Math.min(1, ((x - p.ax) * dx + (z - p.az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - p.ax - dx * t, z - p.az - dz * t);
};

interface Stretch {
  pieces: Piece[];
  x: number;
  z: number;
  seed: number;
  /** Share of the full planting: less where roads crowd together, as in the village, so it costs about the same there. */
  share: number;
}

/** Stretches within CROWD_M that a lone road has, and a bit over. */
const UNCROWDED = 10;
const CROWD_M = 60;

/** Works out what grows where. No drawing here, so it can be tested on its own. */
export class VergePlan {
  readonly stretches: Stretch[] = [];
  private readonly all: Piece[] = [];
  private readonly o: VergeOptions;

  constructor(o: VergeOptions) {
    this.o = o;
    for (const l of o.lines) {
      const n = l.x.length;
      const pieces: Piece[] = [];
      for (let i = 0; i < (l.loop ? n : n - 1); i++) {
        const j = (i + 1) % n;
        pieces.push({ ax: l.x[i]!, az: l.z[i]!, ay: l.ele[i]!, bx: l.x[j]!, bz: l.z[j]!, by: l.ele[j]! });
      }
      this.all.push(...pieces);
      if (!l.marks) continue; // curves inside a junction: the roads they join have the verges
      for (let i = 0; i < pieces.length; i += PIECES) {
        const p = pieces.slice(i, i + PIECES);
        const e = p[p.length - 1]!;
        this.stretches.push({ pieces: p, x: (p[0]!.ax + e.bx) / 2, z: (p[0]!.az + e.bz) / 2, seed: (o.seed ^ Math.imul(this.stretches.length + 1, 2654435761)) >>> 0, share: 1 });
      }
    }
    for (const s of this.stretches) {
      const n = this.stretches.filter((t) => (t.x - s.x) ** 2 + (t.z - s.z) ** 2 < CROWD_M ** 2).length;
      s.share = Math.max(0.3, Math.min(1, UNCROWDED / n));
    }
  }

  plant(s: Stretch, lv: VergeLevel): Plant[] {
    const { height, paved, skip, moorFrom, country } = this.o;
    const rand = xorshift(s.seed);
    const near = this.all.filter((p) => Math.abs(p.ax - s.x) < 50 && Math.abs(p.az - s.z) < 50);
    const out: Plant[] = [];
    // Flowers grow in patches: a colour or two each, round a few spots.
    const patches = [0, 1, 2].map(() => ({ at: rand(), side: rand() < 0.5 ? -1 : 1, c: Math.floor(rand() * 64) }));
    const put = (kind: Plant['kind'], along: number, side: number, off: number, size: number, pick: (moor: boolean) => THREE.Color) => {
      const yaw = rand() * Math.PI * 2;
      const u = Math.max(0, Math.min(0.9999, along)) * s.pieces.length;
      const p = s.pieces[Math.floor(u)]!;
      const f = u - Math.floor(u);
      const dx = p.bx - p.ax;
      const dz = p.bz - p.az;
      const l = Math.hypot(dx, dz) || 1;
      const x = p.ax + dx * f - (dz / l) * off * side;
      const z = p.az + dz * f + (dx / l) * off * side;
      let colour = pick(p.ay > moorFrom + rand() * 60);
      if (kind === 'grass' && country) colour = country.grass(colour.clone(), x, z, p.ay);
      if (skip(x, z) || paved(x, z)) return;
      for (const q of near) if (q !== p && fromPiece(q, x, z) < Math.min(off, GRASS_FROM) - 0.02) return; // another road, or the inside of a bend
      // The bank falls away at 45° from the tarmac's edge until it meets the ground.
      const road = p.ay + (p.by - p.ay) * f + LIFT;
      const y = Math.max(height(x, z), road - Math.max(0, off - HALF));
      out.push({ kind, x, y, z, yaw, size, colour });
    };
    for (let i = 0; i < lv.grass * s.share; i++) {
      const r = rand();
      const off = GRASS_FROM + (GRASS_TO - GRASS_FROM) * r * r; // thickest by the road
      const c = rand();
      put('grass', rand(), rand() < 0.5 ? -1 : 1, off, 0.75 + rand() * 0.6 + r * 0.35, (moor) => {
        const list = moor ? MOOR_GRASS : GRASS;
        return list[Math.floor(c * list.length)]!;
      });
    }
    for (let i = 0; i < lv.flowers * s.share; i++) {
      const g = patches[Math.floor(rand() * patches.length)]!;
      const c = g.c + (rand() < 0.25 ? 1 : 0);
      put('flower', g.at + (rand() - 0.5) * 0.3, g.side, GRASS_FROM + 0.3 + rand() * 2.6, 0.8 + rand() * 0.5, (moor) => {
        const list = moor ? HEATHER : FLOWERS;
        return list[c % list.length]!;
      });
    }
    for (let i = 0; i < lv.grit * s.share; i++) {
      const c = GRIT[Math.floor(rand() * GRIT.length)]!;
      put('grit', rand(), rand() < 0.5 ? -1 : 1, GRIT_FROM + (GRIT_TO - GRIT_FROM) * rand(), 0.6 + rand() * rand() * 1.8, () => c);
    }
    return out;
  }
}

/** A shape from triangles, each corner [x, y, z, how light], lit as if it all faced up: like the ground it stands on. */
function shape(tris: [number, number, number, number][]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flatMap((v) => v.slice(0, 3)), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(tris.flatMap(() => [0, 1, 0]), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tris.flatMap((v) => [v[3], v[3], v[3]]), 3));
  return g;
}

/** Five blades leaning out from one root. */
function tuft(): THREE.BufferGeometry {
  const v: [number, number, number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4;
    const r = 0.03 + (i % 3) * 0.02;
    const h = 0.17 + ((i * 7) % 5) * 0.03;
    const w = 0.02;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    const lean = 0.05 + (i % 2) * 0.05;
    v.push([cx - Math.sin(a) * w, 0, cz + Math.cos(a) * w, 0.66], [cx + Math.sin(a) * w, 0, cz - Math.cos(a) * w, 0.66], [cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean, 1.12]);
  }
  return shape(v);
}

/** A stalk with a small flat head, tipped a little. */
function flower(): THREE.BufferGeometry {
  const v: [number, number, number, number][] = [[-0.006, 0, 0, 0.12], [0.006, 0, 0, 0.12], [0, 0.3, 0, 0.12]];
  const at = (k: number): [number, number, number, number] => {
    const a = (k / 5) * Math.PI * 2;
    return [Math.cos(a) * 0.045, 0.3 + Math.cos(a) * 0.02, Math.sin(a) * 0.045, 0.95];
  };
  for (let k = 0; k < 5; k++) v.push([0, 0.315, 0, 1.1], at(k + 1), at(k));
  return shape(v);
}

/** A flattish stone. */
function stone(): THREE.BufferGeometry {
  const v: [number, number, number, number][] = [];
  for (let k = 0; k < 4; k++) {
    const p = (j: number): [number, number, number, number] => [Math.cos((j * Math.PI) / 2) * (j % 2 ? 0.022 : 0.034), 0, Math.sin((j * Math.PI) / 2) * 0.026, 0.7];
    v.push([0.004, 0.022, 0, 1.15], p(k + 1), p(k));
  }
  return shape(v);
}

const KINDS = ['grass', 'flower', 'grit'] as const;

interface Planted {
  group: THREE.Group;
  meshes: THREE.InstancedMesh[];
}

export class Verge {
  readonly group = new THREE.Group();
  private readonly plan: VergePlan;
  private level: VergeLevel | null = null;
  private readonly planted = new Map<number, Planted>();
  private readonly u = { uTime: { value: 0 }, uWind: { value: 1 }, uRange: { value: 1 } };
  private readonly mat: THREE.MeshLambertMaterial;
  private readonly geos = { grass: tuft(), flower: flower(), grit: stone() };

  constructor(o: VergeOptions) {
    this.plan = new VergePlan(o);
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.mat.onBeforeCompile = (sh) => {
      addMist(sh);
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;\nuniform float uRange;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec3 at = instanceMatrix[3].xyz;
  transformed *= 1.0 - smoothstep(uRange * 0.6, uRange, distance(at.xz, cameraPosition.xz));
  // Gusts run downwind over the verge; the tips move and the roots don't.
  vec2 down = vec2(${WIND_DIR.x.toFixed(3)}, ${WIND_DIR.z.toFixed(3)});
  float gust = sin(uTime * 1.9 - dot(at.xz, down) * 0.45) + 0.5 * sin(uTime * 4.3 + at.x * 1.7 + at.z * 2.3);
  float push = (0.35 + 0.4 * gust) * uWind * position.y * position.y;
  vec3 off = vec3(down.x * push, 0.0, down.y * push);
  mat3 turn = mat3(instanceMatrix);
  transformed += (off * turn) / dot(turn[0], turn[0]);
}
#endif`,
        );
      // Both sides of a blade are lit like the ground, not one dark.
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\n\tvec3 nonPerturbedNormal = normal;');
    };
  }

  /** What the quality level affords (null: nothing). */
  setLevel(lv: VergeLevel | null): void {
    if (lv?.range === this.level?.range) return;
    for (const k of [...this.planted.keys()]) this.takeUp(k);
    this.level = lv;
    this.u.uRange.value = lv?.range ?? 1;
    this.group.visible = !!lv;
  }

  /** Once a frame: plant what has come near (one stretch at a time, nearest first), take up what is behind. */
  update(x: number, z: number, t: number, wind: number): void {
    const lv = this.level;
    if (!lv) return;
    this.u.uTime.value = t;
    this.u.uWind.value = wind;
    const reach = lv.range + PIECES * 5 + 2;
    let next = -1;
    let best = reach * reach;
    this.plan.stretches.forEach((s, i) => {
      const q = (s.x - x) ** 2 + (s.z - z) ** 2;
      const p = this.planted.get(i);
      if (p) {
        p.group.visible = q < reach * reach;
        if (q > (reach + 25) ** 2) this.takeUp(i);
      } else if (q < best) {
        best = q;
        next = i;
      }
    });
    if (next >= 0) this.planted.set(next, this.build(next, lv));
  }

  private build(i: number, lv: VergeLevel): Planted {
    const all = this.plan.plant(this.plan.stretches[i]!, lv);
    const group = new THREE.Group();
    const meshes: THREE.InstancedMesh[] = [];
    const o = new THREE.Object3D();
    for (const kind of KINDS) {
      const items = all.filter((p) => p.kind === kind);
      if (!items.length) continue;
      const m = new THREE.InstancedMesh(this.geos[kind], this.mat, items.length);
      items.forEach((p, k) => {
        o.position.set(p.x, p.y - 0.01, p.z);
        o.rotation.y = p.yaw;
        o.scale.setScalar(p.size);
        o.updateMatrix();
        m.setMatrixAt(k, o.matrix);
        m.setColorAt(k, p.colour);
      });
      m.receiveShadow = true;
      m.computeBoundingSphere();
      meshes.push(m);
      group.add(m);
    }
    this.group.add(group);
    return { group, meshes };
  }

  private takeUp(i: number): void {
    const p = this.planted.get(i);
    if (!p) return;
    this.group.remove(p.group);
    for (const m of p.meshes) m.dispose();
    this.planted.delete(i);
  }

  dispose(): void {
    for (const k of [...this.planted.keys()]) this.takeUp(k);
    for (const g of Object.values(this.geos)) g.dispose();
    this.mat.dispose();
  }
}
