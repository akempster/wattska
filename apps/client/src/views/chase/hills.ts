/**
 * Distant hills: two ridgelines round the horizon so it isn't empty. A nearer ring of
 * green-grey hills and a farther one of higher, bluer mountains with snow on the
 * tallest peaks. The ring moves with the camera (it is "at infinity", like the sky),
 * isn't fogged, and fades to the horizon colour at its foot so it rises out of the
 * haze that hides the end of the modelled ground. On a coast the hills drop away
 * over the sea.
 */
import * as THREE from 'three';
import { xorshift } from './random.ts';

export interface HillsOptions {
  /** World height of the hills' foot (the valley floor or the sea). */
  baseY: number;
  /** Seed so each world gets its own skyline. */
  seed: number;
  /** The horizon/fog colour the foot fades into. */
  horizon: string;
  /** Horizontal direction towards the sun (x, z), for light and shade on the slopes. */
  sun: { x: number; z: number };
  /** Whether the land in this direction (unit x, z) gives way to sea. */
  seaward?: (dx: number, dz: number) => boolean;
}

interface Ridge {
  radius: number;
  /** Typical height (m). */
  height: number;
  colour: string;
  /** How far the colour is washed towards the horizon (0–1): farther is paler. */
  haze: number;
  /** Peaks above this (m) are white; Infinity for none. */
  snowAbove: number;
}

const RIDGES: Ridge[] = [
  { radius: 7000, height: 1250, colour: '#7d8fa8', haze: 0.55, snowAbove: 1300 },
  { radius: 5200, height: 560, colour: '#5f7d66', haze: 0.5, snowAbove: Infinity },
];

const SEGMENTS = 384;
/** Vertices up each column: foot, three up the slope, snow line, top. */
const ROWS = 6;
const SNOW = new THREE.Color('#f1f5f8');

/** A periodic skyline round the circle: big shapes, then ridges, then crags. */
function skyline(rand: () => number): (a: number) => number {
  const p = Array.from({ length: 6 }, () => rand() * Math.PI * 2);
  return (a) => {
    const ridged = 1 - Math.abs(Math.sin(11 * a + p[3]!));
    return (
      0.55 +
      0.22 * Math.sin(2 * a + p[0]!) +
      0.16 * Math.sin(5 * a + p[1]!) +
      0.1 * Math.sin(9 * a + p[2]!) +
      0.12 * ridged * ridged +
      0.05 * Math.sin(23 * a + p[4]!) +
      0.025 * Math.sin(47 * a + p[5]!)
    );
  };
}

/** Light and shade over the slopes, about −1 to 1: spurs and hollows leaning across the face, as far apart up it as along it. `a` is the way round (radians), `up` metres. */
function relief(p: number[], a: number, up: number, radius: number): number {
  const u = Math.round(radius / 420); // whole waves, so the ring joins up
  const v = up / 230;
  return 0.5 * Math.sin(u * a + 1.3 * v + p[0]! + 1.2 * Math.sin(5 * a + p[1]!)) + 0.32 * Math.sin(2 * u * a - 1.9 * v + p[2]!) + 0.18 * Math.sin(3 * u * a + 3.1 * v + p[3]!);
}

/** The ring, centred on the origin: move it to the camera's x and z every frame. */
export function distantHills(o: HillsOptions): THREE.Mesh {
  const rand = xorshift(o.seed * 2654435761);
  const horizon = new THREE.Color(o.horizon);
  const sunLen = Math.hypot(o.sun.x, o.sun.z) || 1;
  const sx = o.sun.x / sunLen;
  const sz = o.sun.z / sunLen;

  // How much land there is in each direction (1 = hills, ~0.12 = only a far headland over the sea), smoothed.
  const land: number[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const a = (i / SEGMENTS) * Math.PI * 2;
    land.push(o.seaward?.(Math.cos(a), Math.sin(a)) ? 0.12 : 1);
  }
  const smooth = land.map((_, i) => {
    let s = 0;
    for (let k = -12; k <= 12; k++) s += land[(i + k + SEGMENTS) % SEGMENTS]!;
    return s / 25;
  });

  const pos: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const c = new THREE.Color();
  for (const r of RIDGES) {
    const shape = skyline(rand);
    const phases = Array.from({ length: 4 }, () => rand() * Math.PI * 2);
    const base = new THREE.Color(r.colour).lerp(horizon, r.haze);
    const first = pos.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = (i / SEGMENTS) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const h = Math.max(0, r.height * shape(a) * smooth[i % SEGMENTS]!);
      // Light: the side we see faces back towards the camera; it's lit when the sun is behind us,
      // and slopes turned towards the sun along the ridge catch a little more. Only the broad lie of
      // the land counts: taken crag by crag, each one drew a stripe from the ridge to the foot.
      const slope = (r.height * (shape(a + 0.09) - shape(a - 0.09))) / (0.18 * r.radius);
      const facing = -(dx * sx + dz * sz);
      const along = -dz * sx + dx * sz;
      const light = 0.88 + 0.12 * facing + 0.35 * Math.max(-0.3, Math.min(0.3, slope * along));
      const x = dx * r.radius;
      const z = dz * r.radius;
      // Foot (in the haze), up the slope, snow line (or near the top, on lower hills), top.
      const line = Math.max(h * 0.75, Math.min(h * 0.97, r.snowAbove));
      pos.push(x, o.baseY - 60, z);
      col.push(horizon.r, horizon.g, horizon.b);
      for (const up of [h * 0.25, h * 0.45, h * 0.62, line, h]) {
        const snow = up === h && h > r.snowAbove + 40;
        c.copy(snow ? SNOW : base).multiplyScalar(snow ? 1 : light + 0.07 * relief(phases, a, up, r.radius));
        c.lerp(horizon, snow ? r.haze * 0.6 : 0.6 * Math.max(0, 1 - up / (h * 0.75 || 1)));
        pos.push(x, o.baseY + up, z);
        col.push(c.r, c.g, c.b);
      }
      if (i > 0) {
        const v = first + i * ROWS;
        const u = v - ROWS;
        for (let k = 0; k < ROWS - 1; k++) index.push(u + k, v + k, u + k + 1, v + k, v + k + 1, u + k + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
