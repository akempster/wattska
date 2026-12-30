/** Smooth tubes of changing thickness: limbs, cloth and frame tubes. */
import * as THREE from 'three';

/** A slice across a tube. */
export interface Ring {
  p: THREE.Vector3;
  /** Half its size towards the inside of the bend (down or back), the other way, and to each side (m). */
  under: number;
  over: number;
  side: number;
  /** Turned about the tube's own line, the right side going down (rad). */
  roll?: number;
}

const T = new THREE.Vector3();
const S = new THREE.Vector3();
const N = new THREE.Vector3();
const DU = new THREE.Vector3();
const DV = new THREE.Vector3();

/**
 * The surface through a row of rings, `around` points to each. Its shape can be set again every frame.
 * Texture u goes round from underneath (0), by the right side (0.25) and over the top (0.5); v goes along.
 */
export class Loft {
  readonly geo = new THREE.BufferGeometry();
  private readonly pos: Float32Array;
  private readonly nor: Float32Array;
  private readonly rings: number;
  private readonly around: number;
  /** How far out each point is, as a share of the thickness; and the way round, once for all. */
  private readonly out: Float32Array;
  private readonly cos: number[];
  private readonly sin: number[];

  /** `shape` moves points in or out: round (0 to 1), along (0 to 1) → a share of the thickness. */
  constructor(rings: number, around: number, shape?: (u: number, v: number) => number) {
    this.rings = rings;
    this.around = around;
    const w = around + 1;
    const turn = Array.from({ length: w }, (_, j) => ((j % around) / around) * Math.PI * 2);
    this.cos = turn.map(Math.cos);
    this.sin = turn.map(Math.sin);
    this.out = new Float32Array(rings * w).fill(1);
    this.pos = new Float32Array(rings * w * 3);
    this.nor = new Float32Array(rings * w * 3);
    const uv = new Float32Array(rings * w * 2);
    const idx: number[] = [];
    for (let i = 0; i < rings; i++)
      for (let j = 0; j < w; j++) {
        if (shape) this.out[i * w + j] = 1 + shape((j % around) / around, i / (rings - 1));
        uv[(i * w + j) * 2] = j / around;
        uv[(i * w + j) * 2 + 1] = i / (rings - 1);
        if (i + 1 === rings || j === around) continue;
        const a = i * w + j;
        idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
  }

  set(rings: readonly Ring[]): this {
    const { pos, nor, around, cos, sin, out } = this;
    const n = this.rings;
    const w = around + 1;
    for (let i = 0; i < n; i++) {
      const r = rings[i]!;
      // Rings can share a middle (where an edge turns in): look further along for the way it runs.
      let k = 0;
      do {
        k++;
        T.subVectors(rings[Math.min(n - 1, i + k)]!.p, rings[Math.max(0, i - k)]!.p);
      } while (k < n && T.lengthSq() < 1e-12);
      T.normalize();
      S.set(0, 0, 1).addScaledVector(T, -T.z).normalize();
      N.crossVectors(T, S);
      if (r.roll) {
        S.multiplyScalar(Math.cos(r.roll)).addScaledVector(N, Math.sin(r.roll));
        N.crossVectors(T, S);
      }
      for (let j = 0; j < w; j++) {
        const c = cos[j]!;
        const far = out[i * w + j]!;
        const up = c * (c > 0 ? r.under : r.over) * far;
        const across = sin[j]! * r.side * far;
        const o = (i * w + j) * 3;
        pos[o] = r.p.x + N.x * up + S.x * across;
        pos[o + 1] = r.p.y + N.y * up + S.y * across;
        pos[o + 2] = r.p.z + N.z * up + S.z * across;
      }
    }
    const at = (i: number, j: number) => (i * w + ((j + around) % around)) * 3;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < w; j++) {
        const u0 = at(i, j - 1);
        const u1 = at(i, j + 1);
        const v0 = at(Math.max(0, i - 1), j);
        const v1 = at(Math.min(n - 1, i + 1), j);
        DU.set(pos[u1]! - pos[u0]!, pos[u1 + 1]! - pos[u0 + 1]!, pos[u1 + 2]! - pos[u0 + 2]!);
        DV.set(pos[v1]! - pos[v0]!, pos[v1 + 1]! - pos[v0 + 1]!, pos[v1 + 2]! - pos[v0 + 2]!);
        DV.cross(DU);
        // Where a tube closes to a point there's no way round it: it faces along.
        if (DV.lengthSq() < 1e-16) DV.subVectors(rings[i]!.p, rings[i ? i - 1 : 1]!.p);
        DV.normalize().toArray(nor, (i * w + j) * 3);
      }
    this.geo.attributes.position!.needsUpdate = true;
    this.geo.attributes.normal!.needsUpdate = true;
    return this;
  }
}

/** A value along a list of [at, value] pairs, eased between them. */
export function along(keys: readonly (readonly [number, number])[], x: number): number {
  let i = 0;
  while (i < keys.length - 2 && x > keys[i + 1]![0]) i++;
  const [x0, a] = keys[i]!;
  const [x1, b] = keys[i + 1]!;
  const t = Math.max(0, Math.min(1, (x - x0) / (x1 - x0)));
  return a + (b - a) * t * t * (3 - 2 * t);
}

/** A tube that stays put, through some points. `size(t)`: half its height and half its width; it's closed at both ends. */
export function tube(points: readonly THREE.Vector3[], size: (t: number) => readonly [number, number], opts: { rings?: number; around?: number; round?: number } = {}): THREE.BufferGeometry {
  const curve = points.length > 2 ? new THREE.CatmullRomCurve3([...points], false, 'centripetal') : new THREE.LineCurve3(points[0]!, points[1]!);
  const n = opts.rings ?? (points.length > 2 ? 28 : 12);
  const cap = [0, 0.6, 0.9];
  const end = opts.round ?? 0.004;
  const len = curve.getLength();
  const rings: Ring[] = [];
  const add = (t: number, k: number) => {
    const [h, w] = size(t);
    rings.push({ p: curve.getPointAt(t), under: h * k, over: h * k, side: w * k });
  };
  cap.forEach((k, i) => add((end * i) / cap.length / len, k));
  for (let i = 0; i < n; i++) add((end + ((len - 2 * end) * i) / (n - 1)) / len, 1);
  [...cap].reverse().forEach((k, i) => add(Math.min(1, 1 - (end * (cap.length - 1 - i)) / cap.length / len), k));
  return new Loft(rings.length, opts.around ?? 16).set(rings).geo;
}
