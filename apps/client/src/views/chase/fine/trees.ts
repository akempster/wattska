/** The shapes of fine trees: a trunk with branches, and cards of leaves, in three amounts of detail. */
import * as THREE from 'three';
import { xorshift } from '../random.ts';
import { BARK_V } from './leaves.ts';

/** Triangles being gathered, with the normals leaves are lit by (those of the crown, not of the card). */
export class Shape {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  vertex(p: THREE.Vector3Like, n: THREE.Vector3Like, u: number, v: number, c: THREE.Color, light: number): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c.r * light, c.g * light, c.b * light);
    return this.pos.length / 3 - 1;
  }

  /** A tapering round limb from a to b. */
  limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, sides: number, c: THREE.Color): void {
    const d = b.clone().sub(a).normalize();
    const x = new THREE.Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize();
    const y = d.clone().cross(x);
    const first = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2;
      const n = x.clone().multiplyScalar(Math.cos(t)).addScaledVector(y, Math.sin(t));
      this.vertex(a.clone().addScaledVector(n, ra), n, i / sides, 0.005, c, 0.85);
      this.vertex(b.clone().addScaledVector(n, rb), n, i / sides, BARK_V - 0.015, c, 1);
    }
    for (let i = 0; i < sides; i++) {
      const p = first + i * 2;
      this.idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
    }
  }

  /** A card centred at `at`, along the unit vectors `u` and `v`, `w` × `h`. Light differs along v. */
  card(at: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, w: number, h: number, n: (p: THREE.Vector3) => THREE.Vector3, c: THREE.Color, light: (p: THREE.Vector3) => number): void {
    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const;
    const ids = corners.map(([a, b]) => {
      const p = at.clone().addScaledVector(u, a * w).addScaledVector(v, b * h);
      return this.vertex(p, n(p), a + 0.5, BARK_V + 0.01 + (b + 0.5) * (1 - BARK_V - 0.01), c, light(p));
    });
    this.idx.push(ids[0]!, ids[1]!, ids[2]!, ids[0]!, ids[2]!, ids[3]!);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** A direction spread evenly over the sphere. */
function anyWay(rand: () => number): THREE.Vector3 {
  const y = rand() * 2 - 1;
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(1 - y * y);
  return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
}

/** Two unit vectors square to `n`, turned by `turn`. */
function across(n: THREE.Vector3, turn: number): [THREE.Vector3, THREE.Vector3] {
  const a = new THREE.Vector3(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0).cross(n).normalize();
  const b = n.clone().cross(a);
  return [a.clone().multiplyScalar(Math.cos(turn)).addScaledVector(b, Math.sin(turn)), b.multiplyScalar(Math.cos(turn)).addScaledVector(a, -Math.sin(turn))];
}

export interface Broadleaf {
  seed: number;
  /** Height of the crown's foot and of its top, and how far it spreads (m). */
  foot: number;
  top: number;
  spread: number;
  /** A column: its boughs keep close to the trunk. */
  upright?: boolean;
  /** Trunk's radius at the ground. */
  trunk: number;
  leaf: string;
  bark: string;
}

/** Cards in the crown at each amount of detail, and how much bigger they are to make up for being fewer. */
const LEAF_CARDS = [620, 150, 34] as const;
const LEAF_SIZE = [1, 1.75, 3.1] as const;

export function broadleaf(o: Broadleaf, detail: 0 | 1 | 2): THREE.BufferGeometry {
  const rand = xorshift(o.seed);
  const s = new Shape();
  const leaf = new THREE.Color(o.leaf);
  const bark = new THREE.Color(o.bark);
  const mid = (o.foot + o.top) / 2;
  const tall = (o.top - o.foot) / 2;
  // The crown is a heap of rounded boughs.
  const boughs = Array.from({ length: 9 }, (_, i) => {
    const a = i * 2.4 + rand() * 0.6;
    const u = i / 8;
    const out = o.spread * (i === 8 ? 0.05 : o.upright ? 0.22 : 0.62) * Math.sin(Math.PI * (0.22 + u * 0.62)) * (0.85 + rand() * 0.3);
    const r = o.spread * (0.46 + rand() * 0.16);
    return { c: new THREE.Vector3(Math.cos(a) * out, o.foot + r * 0.7 + (o.top - o.foot - r * 1.55) * u, Math.sin(a) * out), r };
  });
  const sides = [9, 6, 4][detail]!;
  const fork = new THREE.Vector3((rand() - 0.5) * 0.3, o.foot + tall * 0.35, (rand() - 0.5) * 0.3);
  s.limb(new THREE.Vector3(0, -0.6, 0), new THREE.Vector3(fork.x * 0.4, o.foot * 0.35, fork.z * 0.4), o.trunk * 1.35, o.trunk, sides, bark);
  s.limb(new THREE.Vector3(fork.x * 0.4, o.foot * 0.35, fork.z * 0.4), fork, o.trunk, o.trunk * 0.66, sides, bark);
  if (detail < 2) for (const b of boughs) s.limb(fork, b.c, o.trunk * 0.5, o.trunk * 0.1, detail ? 3 : 5, bark);
  const heart = new THREE.Vector3(0, mid - tall * 0.25, 0);
  const n = (p: THREE.Vector3) => p.clone().sub(heart).normalize().add(new THREE.Vector3(0, 0.25, 0)).normalize();
  const size = o.spread * 0.42 * LEAF_SIZE[detail]!;
  for (let i = 0; i < LEAF_CARDS[detail]!; i++) {
    const b = boughs[i % boughs.length]!;
    const d = anyWay(rand);
    if (d.y < -0.35) d.y *= -0.6;
    const deep = Math.sqrt(rand()) * 0.35;
    const at = b.c.clone().addScaledVector(d.normalize(), b.r * (0.98 - deep) * (detail === 2 ? 0.72 : 1));
    // Cards face mostly outwards, tipped at random.
    const face = d.clone().addScaledVector(anyWay(rand), 0.75).normalize();
    const [u, v] = across(face, rand() * Math.PI * 2);
    const up = (at.y - o.foot) / (o.top - o.foot);
    const inside = Math.min(1, Math.hypot(at.x, (at.y - mid) * (o.spread / tall), at.z) / o.spread);
    const light = (0.42 + 0.38 * up + 0.42 * inside) * (0.86 + rand() * 0.28);
    const w = size * (0.8 + rand() * 0.45);
    s.card(at, u, v, w, w, n, leaf, () => light);
  }
  return s.build();
}

export interface Conifer {
  seed: number;
  height: number;
  /** Height the branches start at, and how far the lowest reach (m). */
  foot: number;
  spread: number;
  trunk: number;
  leaf: string;
  bark: string;
}

/** Rings of branches up the trunk, and branches in each. */
const RINGS = [30, 16, 8] as const;
const BRANCHES = [11, 7, 5] as const;

export function conifer(o: Conifer, detail: 0 | 1 | 2): THREE.BufferGeometry {
  const rand = xorshift(o.seed);
  const s = new Shape();
  const leaf = new THREE.Color(o.leaf);
  const bark = new THREE.Color(o.bark);
  s.limb(new THREE.Vector3(0, -0.6, 0), new THREE.Vector3(0, o.height * 0.93, 0), o.trunk, o.trunk * 0.1, [8, 5, 4][detail]!, bark);
  const rings = RINGS[detail]!;
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < rings; i++) {
    const u = i / (rings - 1);
    const y = o.foot + (o.height - o.foot) * u ** 0.92;
    const reach = o.spread * (1 - u) ** 0.85 * (0.88 + rand() * 0.24) + 0.28;
    const n = Math.max(4, Math.round(BRANCHES[detail]! * (1 - u * 0.4)));
    const turn = rand() * 6.28;
    for (let k = 0; k < n; k++) {
      const a = turn + ((k + rand() * 0.5) / n) * Math.PI * 2;
      // Young branches near the top reach up; old ones droop.
      const droop = 0.42 - u * 0.85 + (rand() - 0.5) * 0.2;
      const along = new THREE.Vector3(Math.cos(a) * Math.cos(droop), -Math.sin(droop), Math.sin(a) * Math.cos(droop));
      const len = reach * (0.85 + rand() * 0.3);
      const flat = along.clone().cross(up).normalize();
      const at = new THREE.Vector3(0, y, 0).addScaledVector(along, len / 2);
      const wide = Math.max(0.5, len * [0.72, 0.95, 1.2][detail]!);
      const normal = (p: THREE.Vector3) => new THREE.Vector3(p.x, 0.35 * o.spread, p.z).normalize();
      const light = (p: THREE.Vector3) => (0.55 + 0.75 * Math.min(1, Math.hypot(p.x, p.z) / (reach + 0.01))) * (0.85 + 0.3 * u);
      // Laid nearly flat, and one on edge so it isn't lost seen from the side.
      const lay = flat.clone().applyAxisAngle(along, (rand() - 0.5) * 0.9);
      s.card(at, along, lay, len, wide, normal, leaf, light);
      if (detail < 2 || k % 2) s.card(at, along, lay.clone().applyAxisAngle(along, Math.PI / 2 - 0.3), len, wide * 0.85, normal, leaf, light);
    }
  }
  return s.build();
}
