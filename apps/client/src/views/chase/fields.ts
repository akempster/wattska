/**
 * Life in the fields beside the lanes: flocks of sheep (anywhere, most often up
 * high), herds of cows, rows of round hay bales on stubble, and striped crop
 * fields (wheat, barley, rapeseed, fresh ploughing) in the lowlands. Placed in
 * open ground past the hedges, away from roads, water and buildings, and drawn
 * with the same near-the-camera blocks as the hedges.
 */
import * as THREE from 'three';
import { xorshift } from './random.ts';
import { InstanceBlocks } from './blocks.ts';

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
}

export interface Fields {
  group: THREE.Group;
  update(camX: number, camZ: number, viewM: number): void;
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

/** Parts in one colour each, merged into one geometry with vertex colours. */
function model(parts: { geo: THREE.BufferGeometry; colour: string }[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    const a = g.attributes.position!;
    c.set(p.colour);
    for (let i = 0; i < a.count; i++) {
      pos.push(a.getX(i), a.getY(i), a.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    g.dispose();
    p.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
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
    { geo: box(0.24, 0.2, 0.17, 0.58, 0.64), colour: dark },
    ...legs(0.46, 0.3, 0.14, 0.07).map((geo) => ({ geo, colour: dark })),
  ]);
}

function cow(): THREE.BufferGeometry {
  return model([
    { geo: box(1.5, 0.72, 0.62, 0, 0.98), colour: '#ffffff' },
    { geo: box(0.42, 0.38, 0.3, 0.88, 1.08), colour: '#ffffff' },
    { geo: box(0.14, 0.16, 0.24, 1.12, 0.98), colour: '#e7b8a6' },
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

export function fieldLife(o: FieldOptions): Fields {
  const rand = xorshift(o.seed ^ 0xf1e1d);
  const mat = () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const blocks = new InstanceBlocks([
    { geo: sheep(), mat: mat() },
    { geo: cow(), mat: mat() },
    { geo: bale(), mat: mat() },
  ]);
  const counts = { sheep: 0, cows: 0, bales: 0, crops: 0 };
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  const put = (k: 0 | 1 | 2, x: number, z: number, yaw: number, s: number, c: THREE.Color) => {
    const y = o.height(x, z);
    q.setFromAxisAngle(up, yaw);
    blocks.add(k, new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.05, z), q, new THREE.Vector3(s, s, s)), c, x, z);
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
  return { group: blocks.group, counts, update: (x, z, v) => blocks.update(x, z, v) };
}
