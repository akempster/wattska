/**
 * Ambient shading, worked out once instead of every frame: things get darker towards their
 * feet (in their vertex colours), and the ground darkens softly under and around them. It
 * grounds what the sun's shadows don't reach (they only cover the road near the rider), and
 * what stands in cloud, with no sun to cast any.
 */
import * as THREE from 'three';

/** Give a geometry grey vertex colours by height: `at(y)` is how light it is there (1 = its own colour). */
export function shadeByHeight<T extends THREE.BufferGeometry>(geo: T, at: (y: number) => number): T {
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) col.fill(at(pos.getY(i)), i * 3, i * 3 + 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** From `foot` at y = 0 to `top` at `h` and above. */
export const rising = (foot: number, top: number, h: number) => (y: number) => foot + (top - foot) * Math.max(0, Math.min(1, y / h));

/** Patches are grouped in blocks of this size (m), so only those near the camera are drawn. */
const BLOCK = 200;
/** Above the ground mesh (m), with a depth offset on top. */
const LIFT = 0.04;
const RIM = 8;
const TREE_INDICES = RIM * 3;

interface Block {
  pos: number[];
  alpha: number[];
  idx: number[];
  /** Which trees (by their order) have a patch here: they come last, so a level with fewer trees draws fewer. */
  trees: number[];
  rest: number;
  mesh: THREE.Mesh | null;
  x: number;
  z: number;
}

/** Soft dark patches on the ground: one see-through mesh per block. */
export class GroundShade {
  readonly group = new THREE.Group();
  private blocks = new Map<string, Block>();
  private height: (x: number, z: number) => number;

  constructor(height: (x: number, z: number) => number) {
    this.height = height;
  }

  private block(x: number, z: number): Block {
    const bx = Math.floor(x / BLOCK);
    const bz = Math.floor(z / BLOCK);
    const key = `${bx},${bz}`;
    let b = this.blocks.get(key);
    if (!b) this.blocks.set(key, (b = { pos: [], alpha: [], idx: [], trees: [], rest: 0, mesh: null, x: (bx + 0.5) * BLOCK, z: (bz + 0.5) * BLOCK }));
    return b;
  }

  private point(b: Block, x: number, z: number, alpha: number): number {
    b.pos.push(x, this.height(x, z) + LIFT, z);
    b.alpha.push(alpha);
    return b.alpha.length - 1;
  }

  /** A round patch, darkest in the middle. */
  disc(x: number, z: number, r: number, dark: number): void {
    const b = this.block(x, z);
    const mid = this.point(b, x, z, dark);
    for (let i = 0; i < RIM; i++) {
      const a = (i / RIM) * Math.PI * 2;
      this.point(b, x + Math.cos(a) * r, z + Math.sin(a) * r, 0);
    }
    for (let i = 0; i < RIM; i++) b.idx.push(mid, mid + 1 + ((i + 1) % RIM), mid + 1 + i);
  }

  /** The patch under tree number `n`. Add trees in order, after everything else. */
  tree(n: number, x: number, z: number, r: number, dark: number): void {
    const b = this.block(x, z);
    if (!b.trees.length) b.rest = b.idx.length;
    b.trees.push(n);
    this.disc(x, z, r, dark);
  }

  /** Along a hedge or wall `width` wide, fading out over `reach` metres either side and past the ends. */
  strip(pts: { x: number; z: number }[], width: number, reach: number, dark: number): void {
    if (pts.length < 2) return;
    const past = (a: { x: number; z: number }, b: { x: number; z: number }) => {
      const l = Math.hypot(a.x - b.x, a.z - b.z) || 1;
      return { x: a.x + ((a.x - b.x) / l) * reach, z: a.z + ((a.z - b.z) / l) * reach };
    };
    const line = [past(pts[0]!, pts[1]!), ...pts, past(pts[pts.length - 1]!, pts[pts.length - 2]!)];
    const offs = [-width / 2 - reach, -width / 2, width / 2, width / 2 + reach];
    // Each piece goes in the block its middle is in, with its own points: a run can cross several.
    for (let i = 0; i < line.length - 1; i++) {
      const b = this.block((line[i]!.x + line[i + 1]!.x) / 2, (line[i]!.z + line[i + 1]!.z) / 2);
      const base = b.alpha.length;
      for (const k of [i, i + 1]) {
        const p = line[Math.max(0, k - 1)]!;
        const n = line[Math.min(line.length - 1, k + 1)]!;
        const l = Math.hypot(n.x - p.x, n.z - p.z) || 1;
        const end = k === 0 || k === line.length - 1;
        offs.forEach((o, j) => this.point(b, line[k]!.x - ((n.z - p.z) / l) * o, line[k]!.z + ((n.x - p.x) / l) * o, end || j === 0 || j === 3 ? 0 : dark));
      }
      for (let j = 0; j < 3; j++) b.idx.push(base + j, base + j + 1, base + j + 4, base + j + 1, base + j + 5, base + j + 4);
    }
  }

  /** Round the walls of a building `len` × `wid` m, its length along `rot`. */
  walls(x: number, z: number, rot: number, len: number, wid: number, reach: number, dark: number): void {
    const b = this.block(x, z);
    const base = b.alpha.length;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (const [out, alpha] of [[0, dark], [reach, 0]] as const)
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const lx = u * (len / 2 + out);
        const lz = v * (wid / 2 + out);
        this.point(b, x + lx * c - lz * s, z + lx * s + lz * c, alpha);
      }
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      b.idx.push(base + i, base + j, base + 4 + i, base + j, base + 4 + j, base + 4 + i);
    }
  }

  /** Make the meshes, once everything is added. */
  build(): this {
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const c = new THREE.Color('#0d1a0a');
    for (const b of this.blocks.values()) {
      if (!b.trees.length) b.rest = b.idx.length;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      // Four to a colour: the fourth is how strong the patch is there.
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.alpha.flatMap((a) => [c.r, c.g, c.b, a]), 4));
      geo.setIndex(b.idx);
      b.mesh = new THREE.Mesh(geo, mat);
      this.group.add(b.mesh);
      b.pos = b.alpha = b.idx = [];
    }
    return this;
  }

  /** Only the first `count` trees are drawn: leave out the others' patches. */
  setTrees(count: number): void {
    for (const b of this.blocks.values()) {
      const n = b.trees.findIndex((t) => t >= count);
      b.mesh?.geometry.setDrawRange(0, b.rest + (n < 0 ? b.trees.length : n) * TREE_INDICES);
    }
  }

  /** Show only blocks within `viewM` of the camera. */
  update(camX: number, camZ: number, viewM: number): void {
    const r = viewM + BLOCK * 0.71;
    for (const b of this.blocks.values()) if (b.mesh) b.mesh.visible = (b.x - camX) ** 2 + (b.z - camZ) ** 2 < r * r;
  }
}
