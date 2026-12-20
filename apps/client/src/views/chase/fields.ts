/**
 * Life in the fields beside the lanes: flocks of sheep (anywhere, most often up
 * high), herds of cows, rows of round hay bales on stubble, and striped crop
 * fields (wheat, barley, rapeseed, fresh ploughing) in the lowlands. Placed in
 * open ground past the hedges, away from roads, water and buildings, and drawn
 * with the same near-the-camera blocks as the hedges.
 *
 * The animals graze: each dips its head to the grass and chews, on its own
 * rhythm, in the vertex shader. About one in five near the camera now and then
 * lifts its head and ambles somewhere else in its field.
 */
import * as THREE from 'three';
import { addMist } from './mist.ts';
import { xorshift } from './random.ts';
import { rising } from './shade.ts';
import { InstanceBlocks, type InstanceHandle } from './blocks.ts';

export interface FieldOptions {
  seed: number;
  /** Total road length (m): more road, more fields. */
  roadLengthM: number;
  /** A random point on a road, r in 0–1. */
  roadPoint(r: number): { x: number; z: number };
  height(x: number, z: number): number;
  roadDist(x: number, z: number): number;
  /** Woods here (no fields), from the same noise the trees use. */
  wooded(x: number, z: number): boolean;
  skip(x: number, z: number): boolean;
  /** Told where each bale stands, to shade the ground under it. */
  onBale?(x: number, z: number): void;
}

export interface Fields {
  group: THREE.Group;
  update(camX: number, camZ: number, viewM: number): void;
  /** Moves the grazing and wandering on by `dt` seconds. */
  animate(dt: number): void;
  counts: { sheep: number; cows: number; bales: number; crops: number };
}

/** Above this (m) the fields are sheep pasture. */
const UPLAND = 110;
/** Keep this far from a road centre (past the hedge). */
const CLEAR = 10;
/** Field centres at least this far apart (m), so a herd never wanders into the bales. */
const FIELD_GAP = 50;
/** Crop rows sit this far above the ground (m), clear of its faces. */
const CROP_LIFT = 0.18;
/** Stripe (drill row) width and cell length along the rows (m). */
const STRIPE = 2.4;
const CELL = 6;
/** Crops and their two stripe colours; stubble lies under the bales. */
const CROPS = [
  ['#d6b75e', '#c4a24a'], // ripe wheat
  ['#a3c65a', '#8db24a'], // young barley
  ['#e6d23c', '#cdbb2b'], // rapeseed in flower
  ['#86643f', '#6b4e30'], // fresh ploughing
].map(([a, b]) => [new THREE.Color(a), new THREE.Color(b)] as const);
const STUBBLE = [new THREE.Color('#dccb8f'), new THREE.Color('#c6b074')] as const;
/** Blocks crop geometry is grouped in (m), as for the instanced things. */
const CROP_BLOCK = 400;

/**
 * Parts in one colour each, merged into one geometry with vertex colours. `head` says how far
 * each part's points follow the head when it grazes: all of them, or (for a neck) by a function
 * of x, so the neck's back end stays on the body.
 */
function model(parts: { geo: THREE.BufferGeometry; colour: string; head?: boolean | ((x: number) => number) }[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const head: number[] = [];
  const c = new THREE.Color();
  const light = rising(0.55, 1.04, 0.95);
  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    const a = g.attributes.position!;
    c.set(p.colour);
    for (let i = 0; i < a.count; i++) {
      pos.push(a.getX(i), a.getY(i), a.getZ(i));
      // Darker towards the ground: legs and bellies, and the foot of a bale.
      const s = light(a.getY(i));
      col.push(c.r * s, c.g * s, c.b * s);
      head.push(typeof p.head === 'function' ? Math.max(0, Math.min(1, p.head(a.getX(i)))) : p.head ? 1 : 0);
    }
    g.dispose();
    p.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setAttribute('aHead', new THREE.Float32BufferAttribute(head, 1));
  out.computeVertexNormals();
  return out;
}

const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function legs(len: number, along: number, across: number, t: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const x of [-along, along]) for (const z of [-across, across]) out.push(box(t, len, t, x, len / 2, z));
  return out;
}

function sheep(): THREE.BufferGeometry {
  const dark = '#2c2723';
  return model([
    { geo: new THREE.IcosahedronGeometry(1, 1).scale(0.55, 0.36, 0.34).translate(0, 0.62, 0), colour: '#ffffff' },
    { geo: box(0.22, 0.17, 0.15, 0.48, 0.66), colour: '#ffffff', head: (x) => (x - 0.38) / 0.2 },
    { geo: box(0.24, 0.2, 0.17, 0.58, 0.64), colour: dark, head: true },
    ...legs(0.46, 0.3, 0.14, 0.07).map((geo) => ({ geo, colour: dark })),
  ]);
}

function cow(): THREE.BufferGeometry {
  return model([
    { geo: box(1.5, 0.72, 0.62, 0, 0.98), colour: '#ffffff' },
    { geo: box(0.34, 0.36, 0.28, 0.72, 1.04), colour: '#ffffff', head: (x) => (x - 0.56) / 0.3 },
    { geo: box(0.42, 0.38, 0.3, 0.88, 1.08), colour: '#ffffff', head: true },
    { geo: box(0.14, 0.16, 0.24, 1.12, 0.98), colour: '#e7b8a6', head: true },
    { geo: box(0.1, 0.5, 0.06, -0.76, 0.86), colour: '#ffffff' },
    ...legs(0.64, 0.56, 0.21, 0.14).map((geo) => ({ geo, colour: '#ffffff' })),
  ]);
}

function bale(): THREE.BufferGeometry {
  return model([{ geo: new THREE.CylinderGeometry(0.75, 0.75, 1.2, 12).rotateX(Math.PI / 2).translate(0, 0.72, 0), colour: '#ffffff' }]);
}

const WOOL = ['#efeadf', '#e6e0d2', '#f3f0e8', '#d9d2c4'].map((c) => new THREE.Color(c));
const HIDE = ['#6e4327', '#8a5a34', '#2a2522', '#c9b9a0', '#5b3a24'].map((c) => new THREE.Color(c));
const STRAW = ['#d8b45a', '#cba64e', '#ddbd6a'].map((c) => new THREE.Color(c));
const WRAP = ['#e4e8e3', '#2f3330'].map((c) => new THREE.Color(c));

/** How a head goes down to graze: about this point (m, in the model), this far down and forward, tipped this much. */
interface Graze {
  pivot: [number, number];
  drop: number;
  fwd: number;
  tilt: number;
}
const SHEEP_GRAZE: Graze = { pivot: [0.58, 0.64], drop: 0.4, fwd: 0.1, tilt: 0.8 };
const COW_GRAZE: Graze = { pivot: [0.92, 1.06], drop: 0.68, fwd: 0.16, tilt: 0.9 };

/**
 * An animal's material: head parts (aHead) swing down to the grass and back up, chewing
 * while down, each animal on its own rhythm (from where it stands). aGraze (per animal)
 * fades it out, for one that is walking.
 */
function grazingMaterial(g: Graze, time: { value: number }): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  m.onBeforeCompile = (sh) => {
    addMist(sh);
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
attribute float aHead;
attribute float aGraze;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec2 at = instanceMatrix[3].xz;
  float ph = fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453);
  float s = sin(uTime * (0.3 + ph * 0.35) + ph * 6.2832);
  float down = smoothstep(-0.5, 0.0, s) * aGraze;
  float chew = sin(uTime * 7.0 + ph * 40.0) * 0.015 * down;
  vec2 pv = vec2(${g.pivot[0].toFixed(3)}, ${g.pivot[1].toFixed(3)});
  float a = -${g.tilt.toFixed(3)} * down;
  vec2 q = transformed.xy - pv;
  q = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
  vec2 moved = pv + q + vec2(${g.fwd.toFixed(3)}, -${g.drop.toFixed(3)} - chew) * down;
  transformed.xy = mix(transformed.xy, moved, aHead);
}
#endif`,
      );
  };
  return m;
}

/** How fast animals amble (m/s) and how far from where they were put they wander (m). */
const WALK = [0.35, 0.45];
const ROAM = 7;

interface Walker {
  h: InstanceHandle;
  kind: 0 | 1;
  homeX: number;
  homeZ: number;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  /** Where it is heading, or null while grazing for `wait` more seconds. */
  to: { x: number; z: number } | null;
  wait: number;
  /** How much its head grazes (1) or is up (0). */
  graze: number;
}

export function fieldLife(o: FieldOptions): Fields {
  const rand = xorshift(o.seed ^ 0xf1e1d);
  const mat = () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const time = { value: 0 };
  const blocks = new InstanceBlocks([
    { geo: sheep(), mat: grazingMaterial(SHEEP_GRAZE, time), instanceAttr: 'aGraze' },
    { geo: cow(), mat: grazingMaterial(COW_GRAZE, time), instanceAttr: 'aGraze' },
    { geo: bale(), mat: mat() },
  ]);
  const walkers: Walker[] = [];
  const walkRand = xorshift(o.seed ^ 0x3a1c);
  const counts = { sheep: 0, cows: 0, bales: 0, crops: 0 };
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  const put = (k: 0 | 1 | 2, x: number, z: number, yaw: number, s: number, c: THREE.Color) => {
    const y = o.height(x, z);
    q.setFromAxisAngle(up, yaw);
    const h = blocks.add(k, new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.05, z), q, new THREE.Vector3(s, s, s)), c, x, z);
    // A separate random stream, so picking walkers doesn't move where everything else goes.
    if (k !== 2 && walkRand() < 0.2)
      walkers.push({ h, kind: k, homeX: x, homeZ: z, x, z, yaw, scale: s, to: null, wait: 2 + walkRand() * 20, graze: 1 });
  };
  /** Somewhere a field can have things on it. */
  const open = (x: number, z: number) => o.roadDist(x, z) > CLEAR && !o.skip(x, z) && !o.wooded(x, z);

  // ---- striped fields, one mesh per block
  const crops = new Map<string, { pos: number[]; col: number[]; x: number; z: number }>();
  const cropRects: { x: number; z: number; ux: number; uz: number; hl: number; hw: number }[] = [];
  const inCrop = (x: number, z: number) =>
    cropRects.some((r) => {
      const dx = x - r.x;
      const dz = z - r.z;
      return Math.abs(dx * r.ux + dz * r.uz) < r.hl + 2 && Math.abs(-dx * r.uz + dz * r.ux) < r.hw + 2;
    });
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  /** A field `len` × `wid` m, its rows along `dir`, in two-colour stripes; cells off open ground are left out. */
  const stripes = (cx: number, cz: number, dir: number, len: number, wid: number, pal: readonly [THREE.Color, THREE.Color]) => {
    const ux = Math.cos(dir);
    const uz = Math.sin(dir);
    const tone = 0.94 + rand() * 0.12;
    const cols = pal.map((p) => p.clone().multiplyScalar(tone));
    const nl = Math.max(1, Math.round(len / CELL));
    const nw = Math.max(1, Math.round(wid / STRIPE));
    const at = (i: number, j: number, v: THREE.Vector3) => {
      const al = -len / 2 + (i * len) / nl;
      const ac = -wid / 2 + j * STRIPE;
      const x = cx + ux * al - uz * ac;
      const z = cz + uz * al + ux * ac;
      return v.set(x, o.height(x, z) + CROP_LIFT, z);
    };
    let made = 0;
    for (let j = 0; j < nw; j++)
      for (let i = 0; i < nl; i++) {
        const p00 = at(i, j, new THREE.Vector3());
        const p10 = at(i + 1, j, new THREE.Vector3());
        const p01 = at(i, j + 1, new THREE.Vector3());
        const p11 = at(i + 1, j + 1, new THREE.Vector3());
        if (![p00, p10, p01, p11].every((p) => open(p.x, p.z))) continue;
        const mx = (p00.x + p11.x) / 2;
        const mz = (p00.z + p11.z) / 2;
        const key = `${Math.floor(mx / CROP_BLOCK)},${Math.floor(mz / CROP_BLOCK)}`;
        let blk = crops.get(key);
        if (!blk) {
          blk = {
            pos: [],
            col: [],
            x: (Math.floor(mx / CROP_BLOCK) + 0.5) * CROP_BLOCK,
            z: (Math.floor(mz / CROP_BLOCK) + 0.5) * CROP_BLOCK,
          };
          crops.set(key, blk);
        }
        const colour = cols[j % 2]!;
        for (const [p, q, r] of [
          [p00, p10, p11],
          [p00, p11, p01],
        ] as const) {
          // Wind each face to point up, whichever way the field runs.
          a.copy(p);
          b.copy(q).sub(a);
          c.copy(r).sub(a);
          const flip = b.z * c.x - b.x * c.z < 0;
          const tri = flip ? [p, r, q] : [p, q, r];
          for (const v of tri) {
            blk.pos.push(v.x, v.y, v.z);
            blk.col.push(colour.r, colour.g, colour.b);
          }
        }
        made++;
      }
    return made > 0;
  };

  const want = Math.round(o.roadLengthM / 450);
  const centres: { x: number; z: number }[] = [];
  const plans: { cx: number; cz: number; kind: 'sheep' | 'cows' | 'bales' }[] = [];
  for (let tries = 0, made = 0; made < want && tries < want * 8; tries++) {
    const p = o.roadPoint(rand());
    const a = rand() * Math.PI * 2;
    const r = 28 + rand() * 70;
    const cx = p.x + Math.cos(a) * r;
    const cz = p.z + Math.sin(a) * r;
    if (!open(cx, cz)) continue;
    // One thing per field: keep clear of the fields already made.
    if (centres.some((c) => (c.x - cx) ** 2 + (c.z - cz) ** 2 < FIELD_GAP * FIELD_GAP)) continue;
    const ch = o.height(cx, cz);
    // Not on a steep hillside.
    if (Math.abs(o.height(cx + 15, cz) - ch) > 5 || Math.abs(o.height(cx, cz + 15) - ch) > 5) continue;
    made++;
    centres.push({ x: cx, z: cz });
    const upland = ch > UPLAND;
    const pick = rand();
    const kind = upland ? (pick < 0.85 ? 'sheep' : 'none') : pick < 0.3 ? 'cows' : pick < 0.52 ? 'sheep' : pick < 0.7 ? 'bales' : 'crop';
    if (kind === 'none') continue;
    if (kind === 'crop') {
      const dir = rand() * Math.PI;
      const len = 44 + rand() * 24;
      const wid = 30 + rand() * 14;
      if (stripes(cx, cz, dir, len, wid, CROPS[Math.floor(rand() * CROPS.length)]!)) {
        cropRects.push({ x: cx, z: cz, ux: Math.cos(dir), uz: Math.sin(dir), hl: len / 2, hw: wid / 2 });
        counts.crops++;
      }
      continue;
    }
    plans.push({ cx, cz, kind });
  }

  // Herds, flocks and bales after the crops, so none stands in a crop field.
  for (const { cx, cz, kind } of plans) {
    if (kind === 'bales') {
      // Rows across the field, as the baler left them; a field is all straw or all wrapped.
      const dir = rand() * Math.PI;
      const ux = Math.cos(dir);
      const uz = Math.sin(dir);
      const wrapped = rand() < 0.35;
      const rows = 2 + Math.floor(rand() * 2);
      const per = 3 + Math.floor(rand() * 4);
      // The stubble they were baled from, rows along the same way.
      stripes(cx, cz, dir, per * 9 + 14, rows * 11 + 12, STUBBLE);
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < per; j++) {
          if (rand() < 0.15) continue;
          const along = (j - per / 2) * 9 + (rand() - 0.5) * 3;
          const across = (i - rows / 2) * 11 + (rand() - 0.5) * 2;
          const x = cx + ux * along - uz * across;
          const z = cz + uz * along + ux * across;
          if (!open(x, z) || inCrop(x, z)) continue;
          const pal = wrapped ? WRAP : STRAW;
          put(2, x, z, dir + (rand() - 0.5) * 0.6, 0.95 + rand() * 0.1, pal[Math.floor(rand() * pal.length)]!.clone());
          o.onBale?.(x, z);
          counts.bales++;
        }
      continue;
    }

    // A loose herd or flock, mostly facing the same way, grazing.
    const n = kind === 'cows' ? 4 + Math.floor(rand() * 6) : 6 + Math.floor(rand() * 10);
    const spread = kind === 'cows' ? 16 : 13;
    const heading = rand() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const ra = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * spread;
      const x = cx + Math.cos(ra) * rr;
      const z = cz + Math.sin(ra) * rr;
      if (!open(x, z) || inCrop(x, z)) continue;
      const yaw = heading + (rand() - 0.5) * 2.2;
      if (kind === 'cows') {
        put(1, x, z, yaw, 0.92 + rand() * 0.16, HIDE[Math.floor(rand() * HIDE.length)]!.clone());
        counts.cows++;
      } else {
        put(0, x, z, yaw, 0.85 + rand() * 0.25, WOOL[Math.floor(rand() * WOOL.length)]!.clone());
        counts.sheep++;
      }
    }
  }

  blocks.build();
  const cropMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  for (const blk of crops.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(blk.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(blk.col, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, cropMat);
    mesh.receiveShadow = true;
    // Big and flat: seen from further off than the animals.
    blocks.addObject(mesh, blk.x, blk.z, 2);
  }
  // ---- wandering
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const touched = new Set<THREE.InstancedMesh>();
  const animate = (dt: number) => {
    time.value += dt;
    if (dt <= 0) return;
    touched.clear();
    for (const w of walkers) {
      const mesh = w.h.mesh;
      if (!mesh?.parent?.visible) continue;
      if (!w.to) {
        w.wait -= dt;
        if (w.wait <= 0) {
          // Somewhere else in the same patch, still in the open and out of the crops.
          for (let i = 0; i < 6 && !w.to; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = 2 + Math.random() * ROAM;
            const tx = w.homeX + Math.cos(a) * r;
            const tz = w.homeZ + Math.sin(a) * r;
            if (open(tx, tz) && !inCrop(tx, tz)) w.to = { x: tx, z: tz };
          }
          if (!w.to) w.wait = 5;
        }
      }
      const walking = !!w.to;
      if (w.to) {
        const dx = w.to.x - w.x;
        const dz = w.to.z - w.z;
        const dist = Math.hypot(dx, dz);
        const want = Math.atan2(-dz, dx);
        let turn = want - w.yaw;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        w.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 1.4 * dt);
        // Head up first, then off; turning on the spot before going far.
        if (w.graze < 0.3 && Math.abs(turn) < 0.5) {
          const step = Math.min(dist, WALK[w.kind]! * dt);
          w.x += (dx / dist) * step;
          w.z += (dz / dist) * step;
        }
        if (dist < 0.2) {
          w.to = null;
          w.wait = 6 + Math.random() * 25;
        }
      }
      w.graze += ((walking ? 0 : 1) - w.graze) * (1 - Math.exp(-dt * 1.5));
      const bob = walking && w.graze < 0.3 ? Math.abs(Math.sin(time.value * 6)) * 0.025 : 0;
      at.set(w.x, o.height(w.x, w.z) - 0.05 + bob, w.z);
      q.setFromAxisAngle(up, w.yaw);
      mesh.setMatrixAt(w.h.i, m.compose(at, q, sc.setScalar(w.scale)));
      const g = mesh.geometry.getAttribute('aGraze') as THREE.InstancedBufferAttribute;
      g.setX(w.h.i, w.graze);
      g.needsUpdate = true;
      touched.add(mesh);
    }
    for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
  };

  return { group: blocks.group, counts, update: (x, z, v) => blocks.update(x, z, v), animate };
}
