/**
 * Draws a world's scenery (core scenery.ts) in the 3D view: the sea, the
 * river, the bridge, and the landmarks at the named places. Repeated things
 * (houses, fruit trees, rocks…) are instanced, a few draw calls per kind.
 * Landmarks are grouped by detail level, so the quality governor can hide
 * the finer ones on a struggling device.
 */
import * as THREE from 'three';
import { DEEP_BANK_M } from './roads.ts';
import { NO_SURF, WATER_AT, type WaterLook } from './water.ts';
import { type GroundShade, rising, shadeByHeight } from './shade.ts';
import { coastZAt, riverNear, seaDepth, tarnNear, type Landmark, type LandmarkKind, type Scenery, type Shop, type Water } from '@neutron/core';

/** Where the 3D view finds ground height (Ground.surface, falling back to Ground.height). */
export type HeightAt = (x: number, z: number) => number;

export interface SceneryMeshes {
  group: THREE.Group;
  /** Groups of landmarks by detail level (0 always shown). */
  detail: [THREE.Group, THREE.Group, THREE.Group];
  /** Animate: the mill wheel turns, boats bob. `t` in seconds. */
  update(t: number): void;
  dispose(): void;
}

const mat = (color: string, opts: Partial<THREE.MeshLambertMaterialParameters> = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...opts });

/** A roof: a triangular prism along x, `w` wide (z), `h` high, sitting on y = 0. */
function roofGeo(len: number, w: number, h: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(0, h);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  // Extruded along +z: turn it to run along x, centred.
  g.translate(0, 0, -len / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

/** A window or door in a wall: middle and size (m), on the side facing `turn` × 90° from the front, `out` metres from the middle. */
interface Opening {
  u: number;
  y: number;
  w: number;
  h: number;
  turn: 0 | 1 | 2 | 3;
  out: number;
  door?: string;
}

/** Panes and doors in their frames, just proud of the walls, as one geometry. */
function openings(list: Opening[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const o of list) {
    const rect = (w: number, h: number, dy: number, out: number, colour: string) => {
      c.set(colour);
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
        p.set(o.u + (a * w) / 2, o.y + dy + (b * h) / 2, out).applyAxisAngle(up, (o.turn * Math.PI) / 2);
        pos.push(p.x, p.y, p.z);
        col.push(c.r, c.g, c.b);
      }
    };
    rect(o.w + 0.24, o.h + 0.24, 0, o.out + 0.05, '#e9e4d8');
    if (o.door) rect(o.w, o.h + 0.12, -0.06, o.out + 0.1, o.door);
    // Two panes with a bar between.
    else for (const s of [-1, 1]) {
      const y = o.y;
      o.y = y + (s * o.h) / 4;
      rect(o.w, o.h / 2 - 0.05, 0, o.out + 0.1, s > 0 ? '#5d7688' : '#465c6c');
      o.y = y;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Upstairs and downstairs, a door in the middle of the front, and a window or two in each end. */
function houseOpenings(): Opening[] {
  const out: Opening[] = [{ u: 0, y: 1.65, w: 1, h: 2.1, turn: 0, out: 3, door: '#3b4a40' }];
  for (const turn of [0, 2] as const)
    for (const u of [-2.6, 0, 2.6]) for (const y of [2.05, 3.95]) if (turn || u || y > 3) out.push({ u, y, w: 0.95, h: 1.15, turn, out: 3 });
  for (const turn of [1, 3] as const) for (const y of [2.05, 3.95]) out.push({ u: 0, y, w: 0.95, h: 1.15, turn, out: 4 });
  return out;
}

const churchOpenings = (): Opening[] => ([0, 2] as const).flatMap((turn) => [-5, -1.7, 1.7, 5].map((u): Opening => ({ u, y: 3.7, w: 0.9, h: 3, turn, out: 4 })));
const barnOpenings = (): Opening[] => ([1, 3] as const).map((turn): Opening => ({ u: 0, y: 2.3, w: 3.4, h: 3.5, turn, out: 7, door: '#6d2c23' }));
const millOpenings = (): Opening[] => ([0, 2] as const).flatMap((turn) => [-3.4, 0, 3.4].flatMap((u) => [2.4, 5].map((y): Opening => ({ u, y, w: 1, h: 1.2, turn, out: 4 }))));

/** The part of a building's plain windows and doors: the fine level paints its own instead. */
export const OPENINGS = 'openings';

interface Part {
  name?: string;
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  /** Per-variant colours (instance colours), if any. */
  colours?: string[];
  shadow?: boolean;
}

/** The parts each kind is built from, in its own frame: x along `rot`, y up, standing on y = 0. */
function kindParts(): Record<Exclude<LandmarkKind, 'boat' | 'mill' | 'quay' | 'lighthouse' | 'bike-shop'>, Part[]> {
  // Walls darken towards the ground over a couple of metres, crowns towards their undersides.
  const shaded = { vertexColors: true };
  const wall = mat('#ffffff', shaded);
  const stone = mat('#b5ab97', shaded);
  const foot = rising(0.62, 1, 2.4);
  const glass = mat('#ffffff', shaded);
  return {
    house: [
      { geo: shadeByHeight(new THREE.BoxGeometry(8, 5, 6, 1, 4, 1).translate(0, 2.5, 0), foot), mat: wall, colours: ['#efe6d2', '#e6d6b0', '#d8c4a4', '#f3f0ea'], shadow: true },
      { geo: roofGeo(8.6, 6.8, 2.8).translate(0, 5, 0), mat: mat('#ffffff'), colours: ['#9b4a3a', '#5b616b', '#8a4434', '#6a5a4c'], shadow: true },
      { name: OPENINGS, geo: openings(houseOpenings()), mat: glass },
    ],
    church: [
      { geo: shadeByHeight(new THREE.BoxGeometry(16, 7, 8, 1, 5, 1).translate(0, 3.5, 0), foot), mat: stone, shadow: true },
      { geo: roofGeo(16.6, 8.8, 4).translate(0, 7, 0), mat: mat('#5b616b'), shadow: true },
      { geo: shadeByHeight(new THREE.BoxGeometry(4.5, 14, 4.5, 1, 10, 1).translate(9.5, 7, 0), foot), mat: stone, shadow: true },
      { geo: new THREE.ConeGeometry(3.4, 10, 4).rotateY(Math.PI / 4).translate(9.5, 19, 0), mat: mat('#4d535c'), shadow: true },
      { name: OPENINGS, geo: openings(churchOpenings()), mat: glass },
    ],
    barn: [
      { geo: shadeByHeight(new THREE.BoxGeometry(14, 6, 9, 1, 4, 1).translate(0, 3, 0), foot), mat: mat('#8e3b2f', shaded), shadow: true },
      { geo: roofGeo(14.6, 9.8, 3.6).translate(0, 6, 0), mat: mat('#4a4d52'), shadow: true },
      { name: OPENINGS, geo: openings(barnOpenings()), mat: glass },
    ],
    'fruit-tree': [
      { geo: new THREE.CylinderGeometry(0.14, 0.2, 1.6, 5).translate(0, 0.8, 0), mat: mat('#6b4a2f') },
      { geo: shadeByHeight(new THREE.IcosahedronGeometry(1.5, 0).scale(1, 0.85, 1).translate(0, 2.4, 0), (y) => rising(0.6, 1.12, 2.4)(y - 1.2)), mat: mat('#ffffff', shaded), colours: ['#4f8f3a', '#5c9a40', '#477f35'], shadow: true },
    ],
    rock: [{ geo: shadeByHeight(new THREE.DodecahedronGeometry(1, 0).scale(1.2, 0.7, 1).translate(0, 0.2, 0), rising(0.6, 1.05, 0.8)), mat: mat('#8a877c', shaded), shadow: true }],
    snow: [{ geo: new THREE.IcosahedronGeometry(1, 1).scale(1, 0.05, 0.7), mat: mat('#f4f7fb') }],
    cairn: [
      { geo: new THREE.DodecahedronGeometry(0.9, 0).translate(0, 0.6, 0), mat: mat('#8f8b80'), shadow: true },
      { geo: new THREE.DodecahedronGeometry(0.65, 0).translate(0.1, 1.6, 0), mat: mat('#9a968a'), shadow: true },
      { geo: new THREE.DodecahedronGeometry(0.45, 0).translate(-0.05, 2.3, 0), mat: mat('#8a867b'), shadow: true },
    ],
    willow: [
      { geo: new THREE.CylinderGeometry(0.3, 0.45, 3.2, 5).translate(0, 1.6, 0), mat: mat('#6e5a3c') },
      { geo: shadeByHeight(new THREE.LatheGeometry([[3.1, 1], [3.7, 3.2], [2.9, 5.6], [1.4, 7], [0, 7.4]].map(([r, y]) => new THREE.Vector2(r, y)), 9), (y) => rising(0.55, 1.12, 5.5)(y - 1)), mat: mat('#8fae5a', shaded), shadow: true },
    ],
  };
}

/** Soft dark ground under the landmarks of one detail level. */
export function shadeLandmarks(items: Landmark[], detail: number, shade: GroundShade): void {
  for (const l of items) {
    const s = l.scale;
    if (l.detail !== detail) continue;
    if (l.kind === 'house') shade.walls(l.x, l.z, l.rot, 8 * s, 6 * s, 1.8, 0.5);
    else if (l.kind === 'church') shade.walls(l.x, l.z, l.rot, 16 * s, 8 * s, 2.2, 0.5);
    else if (l.kind === 'barn') shade.walls(l.x, l.z, l.rot, 14 * s, 9 * s, 2, 0.5);
    else if (l.kind === 'willow') shade.disc(l.x, l.z, 4.2 * s, 0.55);
    else if (l.kind === 'fruit-tree') shade.disc(l.x, l.z, 1.9 * s, 0.5);
    else if (l.kind === 'rock') shade.disc(l.x, l.z, 1.9 * s, 0.6);
  }
}

/** Instanced meshes for every landmark of the instanced kinds, split by detail level. */
function instanced(items: Landmark[], heightAt: HeightAt, detail: THREE.Group[], disposables: { dispose(): void }[]): void {
  const parts = kindParts();
  for (const [kind, ps] of Object.entries(parts) as [keyof typeof parts, Part[]][]) {
    for (const p of ps) disposables.push(p.geo, p.mat);
    for (let lv = 0; lv < 3; lv++) {
      const list = items.filter((l) => l.kind === kind && l.detail === lv);
      if (!list.length) continue;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const up = new THREE.Vector3(0, 1, 0);
      const s = new THREE.Vector3();
      const v = new THREE.Vector3();
      const c = new THREE.Color();
      for (const [i, part] of ps.entries()) {
        const mesh = new THREE.InstancedMesh(part.geo, part.mat, list.length);
        mesh.userData.part = part.name ?? `${kind} ${i}`;
        list.forEach((l, i) => {
          // Sunk a little so slopes don't show a gap under the walls.
          const y = heightAt(l.x, l.z) - (kind === 'snow' ? 0.15 : kind === 'house' || kind === 'barn' || kind === 'church' ? 0.6 : 0.1);
          q.setFromAxisAngle(up, -l.rot);
          m.compose(v.set(l.x, y, l.z), q, s.setScalar(l.scale));
          mesh.setMatrixAt(i, m);
          if (part.colours) mesh.setColorAt(i, c.set(part.colours[l.variant % part.colours.length]!));
        });
        mesh.castShadow = !!part.shadow;
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        detail[lv]!.add(mesh);
      }
    }
  }
}

function seaMesh(w: Water, minX: number, maxX: number, look: WaterLook): THREE.Mesh {
  // Small pieces near the shore; a few big quads further out.
  const step = 60;
  const x0 = Math.max(w.coastX0, minX - 6000);
  const x1 = Math.min(w.coastX0 + (w.coastZ.length - 1) * 50, maxX + 6000);
  const nx = Math.ceil((x1 - x0) / step) + 1;
  const rows = [-40, 0, 60, 140, 260, 420, 650, 1000, 1600, 2600, 4500, 9000, 20000];
  const pos: number[] = [];
  const col: number[] = [];
  const at: number[] = [];
  const base = new THREE.Color('#3f86ad');
  const deep = new THREE.Color('#2d6e96');
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grid: [number, number, number][][] = [];
  for (let r = 0; r < rows.length; r++) {
    const row: [number, number, number][] = [];
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * step + (r > 0 && r < 6 ? (rnd() - 0.5) * step * 0.4 : 0);
      const z = coastZAt(w, x) + rows[r]! + (r > 0 && r < 6 ? (rnd() - 0.5) * 30 : 0);
      row.push([x, w.seaLevel + (r > 1 && r < 7 ? (rnd() - 0.5) * 0.35 : 0), z]);
    }
    grid.push(row);
  }
  for (let r = 0; r < rows.length - 1; r++)
    for (let i = 0; i < nx - 1; i++) {
      const a = grid[r]![i]!;
      const b = grid[r]![i + 1]!;
      const d = grid[r + 1]![i]!;
      const e = grid[r + 1]![i + 1]!;
      for (const tri of [
        [a, d, b],
        [b, d, e],
      ]) {
        for (const p of tri) {
          const out = p[2] - coastZAt(w, p[0]);
          const c = base.clone().lerp(deep, Math.max(0, Math.min(1, out / 1600)));
          pos.push(p[0], p[1], p[2]);
          col.push(c.r, c.g, c.b);
          at.push(p[0], p[2], out);
        }
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute(WATER_AT, new THREE.Float32BufferAttribute(at, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, look.material({ vertexColors: true, chop: 1, flow: 0 }));
  m.receiveShadow = true;
  return m;
}

function riverMesh(w: Water, look: WaterLook): THREE.Mesh {
  const r = w.river;
  const pos: number[] = [];
  const at: number[] = [];
  let along = 0;
  const idx: number[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[Math.max(0, i - 1)]!;
    const b = r[Math.min(r.length - 1, i + 1)]!;
    const h = Math.atan2(b.z - a.z, b.x - a.x);
    const nx = -Math.sin(h);
    const nz = Math.cos(h);
    // Widens towards the mouth.
    const half = (w.riverW / 2) * (1 + Math.max(0, (i - r.length + 15) / 15) * 2);
    const p = r[i]!;
    pos.push(p.x - nx * half, p.level, p.z - nz * half, p.x + nx * half, p.level, p.z + nz * half);
    if (i) along += Math.hypot(p.x - r[i - 1]!.x, p.z - r[i - 1]!.z);
    at.push(-half, along, NO_SURF, half, along, NO_SURF);
    if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.setAttribute(WATER_AT, new THREE.Float32BufferAttribute(at, 3));
  const m = new THREE.Mesh(g, look.material({ colour: '#4b93b8', chop: 0.55, flow: 1.4 }));
  m.receiveShadow = true;
  return m;
}

/** Half the bridge's length (m). */
export const BRIDGE_HALF = 17;

/** Stone parapets either side of the road where it crosses the river, and piers in the water. All on the road's slope. */
function bridgeMesh(w: Water, roadW: number, disposables: { dispose(): void }[]): THREE.Group {
  const b = w.bridge!;
  const group = new THREE.Group();
  const stone = mat('#a99f8b');
  const wallGeo = new THREE.BoxGeometry(2 * BRIDGE_HALF, 1.1, 0.5);
  const pierGeo = new THREE.BoxGeometry(2.2, 1, roadW + 1.4);
  disposables.push(stone, wallGeo, pierGeo);
  const level = riverNear(w, b.x, b.z).level;
  const slope = Math.atan(b.grade);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(wallGeo, stone);
    wall.position.set(b.x - Math.sin(b.heading) * (roadW / 2 + 0.35) * side, b.ele + 0.6, b.z + Math.cos(b.heading) * (roadW / 2 + 0.35) * side);
    wall.rotation.set(0, -b.heading, slope);
    wall.castShadow = true;
    group.add(wall);
  }
  // Under the deck: a slab, and piers down to the water.
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2 * BRIDGE_HALF, 0.8, roadW + 1.4), stone);
  disposables.push(deck.geometry);
  deck.position.set(b.x, b.ele - 0.45, b.z);
  deck.rotation.set(0, -b.heading, slope);
  group.add(deck);
  // At each end a wall across the bank, as wide as the bank is all the way down: it holds the earth back.
  const half = roadW / 2;
  const end = new THREE.Shape([
    new THREE.Vector2(-half - 0.7, -0.1),
    new THREE.Vector2(half + 0.7, -0.1),
    new THREE.Vector2(half + 0.7 + DEEP_BANK_M, -DEEP_BANK_M),
    new THREE.Vector2(-half - 0.7 - DEEP_BANK_M, -DEEP_BANK_M),
  ]);
  const endGeo = new THREE.ExtrudeGeometry(end, { depth: 1.2, bevelEnabled: false }).translate(0, 0, -0.6).rotateY(Math.PI / 2);
  disposables.push(endGeo);
  for (const side of [-1, 1]) {
    const along = side * (BRIDGE_HALF - 0.5);
    const w = new THREE.Mesh(endGeo, stone);
    w.position.set(b.x + Math.cos(b.heading) * along, b.ele + b.grade * along, b.z + Math.sin(b.heading) * along);
    w.rotation.y = -b.heading;
    w.castShadow = w.receiveShadow = true;
    group.add(w);
  }
  for (const along of [-9, 9]) {
    const pier = new THREE.Mesh(pierGeo, stone);
    const hgt = b.ele + b.grade * along - 0.4 - level + 1.5; // up into the slab
    pier.scale.y = hgt;
    pier.position.set(b.x + Math.cos(b.heading) * along, level - 1.5 + hgt / 2, b.z + Math.sin(b.heading) * along);
    pier.rotation.y = -b.heading;
    group.add(pier);
  }
  return group;
}

/** The mill: a stone house by the river with a wheel that turns. */
function millMesh(l: Landmark, heightAt: HeightAt, w: Water, disposables: { dispose(): void }[]): { group: THREE.Group; wheel: THREE.Object3D } {
  const group = new THREE.Group();
  const stone = mat('#b9ad97');
  const roofM = mat('#4d4a46');
  const wood = mat('#6b4a2f');
  const body = new THREE.Mesh(new THREE.BoxGeometry(11, 7, 8).translate(0, 3.5, 0), stone);
  const roof = new THREE.Mesh(roofGeo(11.6, 8.8, 3.4).translate(0, 7, 0), roofM);
  body.castShadow = roof.castShadow = true;
  const panes = new THREE.Mesh(openings(millOpenings()), mat('#ffffff', { vertexColors: true }));
  panes.userData.part = OPENINGS;
  disposables.push(panes.material);
  group.add(body, roof, panes);
  const y = heightAt(l.x, l.z) - 0.6;
  group.position.set(l.x, y, l.z);
  group.rotation.y = -l.rot;
  // The wheel stands on the river side of the house, turning with the flow.
  const wheel = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.3, 5, 16), wood);
  wheel.add(rim);
  for (let k = 0; k < 8; k++) {
    const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 1.2).translate(0, 1.6, 0), wood);
    paddle.rotation.z = (k / 8) * Math.PI * 2;
    wheel.add(paddle);
  }
  const level = riverNear(w, l.x, l.z).level;
  wheel.position.set(0, Math.max(3.4, level - y + 2.6), 4.8 * -l.variant);
  group.add(wheel);
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) disposables.push(m.geometry);
  });
  disposables.push(stone, roofM, wood);
  return { group, wheel };
}

/** A shop's name board. */
function signTexture(name: string): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 72;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#14352b';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#f7e9c4';
  ctx.font = 'bold 46px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, cv.width / 2, cv.height / 2 + 3);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A bike shop: lit windows either side of the door, a name board, a striped awning, and a board by the road seen from both ways. */
function shopMesh(l: Landmark, name: string, heightAt: HeightAt, disposables: { dispose(): void }[]): THREE.Group {
  const group = new THREE.Group();
  const lambert = (c: string) => {
    const m = mat(c);
    disposables.push(m);
    return m;
  };
  const wall = lambert('#e9dfc8');
  const roofM = lambert('#4b535e');
  const green = lambert('#1f5a45');
  const cream = lambert('#f3ead2');
  const wood = lambert('#6b4a2f');
  const stone = lambert('#a59e8e');
  const glass = new THREE.MeshBasicMaterial({ color: '#ffe2a0' });
  disposables.push(glass);
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, shadow = true) => {
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const FRONT = 3.5;
  // A deep plinth, so a slope never shows under it, with a step out in front.
  put(new THREE.BoxGeometry(12.6, 4, 9.4), stone, 0, -1.85, 0.8, false);
  put(new THREE.BoxGeometry(12, 4.6, 7), wall, 0, 2.3, 0);
  put(roofGeo(12.8, 8, 2.8), roofM, 0, 4.6, 0);
  for (const x of [-3.6, 3.6]) put(new THREE.BoxGeometry(3.8, 2, 0.1), glass, x, 1.6, FRONT + 0.03, false);
  put(new THREE.BoxGeometry(1.5, 2.4, 0.12), green, 0, 1.35, FRONT + 0.04, false);
  // Awning: stripes leaning out over the windows.
  for (let i = 0; i < 10; i++) {
    const s = put(new THREE.BoxGeometry(1.16, 0.08, 1.6), i % 2 ? cream : green, -5.22 + i * 1.16, 2.95, FRONT + 0.7);
    s.rotation.x = 0.35;
  }
  const tex = signTexture(name);
  const signM = new THREE.MeshBasicMaterial({ map: tex });
  disposables.push(tex, signM);
  put(new THREE.BoxGeometry(8.4, 1.2, 0.12), green, 0, 3.9, FRONT + 0.05, false);
  put(new THREE.PlaneGeometry(8.2, 1.1), signM, 0, 3.9, FRONT + 0.22, false);
  // The board on a post at the roadside, its faces along the road.
  put(new THREE.CylinderGeometry(0.09, 0.09, 4.4, 6), wood, 7.4, 1.5, 8.2);
  for (const r of [1, -1]) put(new THREE.PlaneGeometry(3.4, 0.48), signM, 7.4 + r * 0.06, 3.3, 8.2 - 1.2, false).rotation.y = (r * Math.PI) / 2;
  // Bikes for sale in the window light: two wheels and a frame each, on a rail outside.
  const wheelG = new THREE.TorusGeometry(0.33, 0.03, 5, 18);
  disposables.push(wheelG);
  const dark = lambert('#1b1f24');
  ['#b92b27', '#1f5fae', '#e2711d'].forEach((c, i) => {
    const m = lambert(c);
    const x = -4.9 + i * 1.9;
    for (const dx of [-0.5, 0.5]) {
      const w = new THREE.Mesh(wheelG, dark);
      w.position.set(x + dx, 0.5, FRONT + 1.35);
      group.add(w);
    }
    for (const [a, b] of [[-0.5, 0.5, -0.05, 0.45], [-0.05, 0.45, 0.35, 1.0], [-0.15, 0.95, 0.35, 1.0], [-0.05, 0.45, -0.15, 0.95], [0.5, 0.5, 0.35, 1.0]].map((q) => [{ x: q[0]!, y: q[1]! }, { x: q[2]!, y: q[3]! }] as const)) {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const t = put(new THREE.BoxGeometry(len, 0.05, 0.05), m, x + (a.x + b.x) / 2, (a.y + b.y) / 2, FRONT + 1.35, false);
      t.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
    }
  });
  group.position.set(l.x, heightAt(l.x - Math.sin(l.rot) * 5, l.z + Math.cos(l.rot) * 5), l.z);
  group.rotation.y = -l.rot;
  return group;
}

function harbourMeshes(items: Landmark[], heightAt: HeightAt, w: Water, disposables: { dispose(): void }[]) {
  const group = new THREE.Group();
  const boats: { o: THREE.Object3D; phase: number; y: number }[] = [];
  const stone = mat('#a59e8e');
  const white = mat('#f4f4f0');
  const red = mat('#c0392b');
  const lamp = new THREE.MeshBasicMaterial({ color: '#ffe27a' });
  disposables.push(stone, white, red, lamp);
  for (const l of items) {
    if (l.kind === 'quay') {
      const g = new THREE.BoxGeometry(16, 5, 150).translate(0, -2.5 + 2.2, 0);
      disposables.push(g);
      const q = new THREE.Mesh(g, stone);
      q.position.set(l.x, w.seaLevel, l.z + 35);
      q.receiveShadow = true;
      group.add(q);
    } else if (l.kind === 'lighthouse') {
      const parts: [THREE.BufferGeometry, THREE.Material][] = [
        [new THREE.CylinderGeometry(3, 3.4, 3, 8).translate(0, 1.5, 0), stone],
        [new THREE.CylinderGeometry(1.5, 2.1, 14, 10).translate(0, 10, 0), white],
        [new THREE.CylinderGeometry(1.75, 1.85, 2, 10).translate(0, 8, 0), red],
        [new THREE.CylinderGeometry(1.55, 1.65, 2, 10).translate(0, 13, 0), red],
        [new THREE.CylinderGeometry(1.2, 1.2, 1.6, 8).translate(0, 17.8, 0), lamp],
        [new THREE.ConeGeometry(1.6, 1.6, 8).translate(0, 19.4, 0), red],
      ];
      const lh = new THREE.Group();
      for (const [g, m] of parts) {
        disposables.push(g);
        const mesh = new THREE.Mesh(g, m);
        mesh.castShadow = true;
        lh.add(mesh);
      }
      lh.position.set(l.x, w.seaLevel + 2.2, l.z);
      group.add(lh);
    } else if (l.kind === 'boat') {
      const hullColours = ['#2e5c8a', '#b23a2e', '#e8e2d0'];
      const hull = mat(hullColours[l.variant % 3]!);
      const hg = new THREE.BoxGeometry(6, 1.3, 2.3).translate(0, 0.25, 0);
      const cg = new THREE.BoxGeometry(2, 1.3, 1.6).translate(-0.6, 1.5, 0);
      const mg = new THREE.CylinderGeometry(0.07, 0.07, 6, 4).translate(0.8, 3.6, 0);
      disposables.push(hull, hg, cg, mg);
      const b = new THREE.Group();
      b.add(new THREE.Mesh(hg, hull), new THREE.Mesh(cg, white), new THREE.Mesh(mg, white));
      b.scale.setScalar(l.scale);
      b.rotation.y = -l.rot;
      b.position.set(l.x, w.seaLevel, l.z);
      boats.push({ o: b, phase: (l.x * 0.13 + l.z * 0.07) % 6.28, y: w.seaLevel });
      group.add(b);
    }
  }
  void heightAt;
  return { group, boats };
}

export function sceneryMeshes(s: Scenery, heightAt: HeightAt, bounds: { minX: number; maxX: number }, roadW: number, shops: readonly Shop[], look: WaterLook): SceneryMeshes {
  const group = new THREE.Group();
  const detail: [THREE.Group, THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  group.add(...detail);
  const disposables: { dispose(): void }[] = [];
  const sea = seaMesh(s.water, bounds.minX, bounds.maxX, look);
  const river = riverMesh(s.water, look);
  disposables.push(sea.geometry, sea.material as THREE.Material, river.geometry, river.material as THREE.Material);
  group.add(sea, river);
  if (s.water.bridge) group.add(bridgeMesh(s.water, roadW, disposables));
  for (const t of s.water.tarns) {
    // Dark and still: a hill lake, sheltered, with small ripples.
    const g = new THREE.CircleGeometry(t.r + 2, 48).rotateX(-Math.PI / 2);
    const p = g.getAttribute('position');
    g.setAttribute(WATER_AT, new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getZ(i), NO_SURF]).flat(), 3));
    const m = look.material({ colour: '#33667f', chop: 0.3, flow: 0 });
    disposables.push(g, m);
    const lake = new THREE.Mesh(g, m);
    lake.position.set(t.x, t.level, t.z);
    lake.receiveShadow = true;
    group.add(lake);
  }
  instanced(s.landmarks, heightAt, detail, disposables);
  const mill = s.landmarks.find((l) => l.kind === 'mill');
  const m = mill ? millMesh(mill, heightAt, s.water, disposables) : null;
  if (m) detail[0].add(m.group);
  for (const l of s.landmarks) if (l.kind === 'bike-shop') detail[0].add(shopMesh(l, shops[l.variant]!.name, heightAt, disposables));
  const hb = harbourMeshes(s.landmarks.filter((l) => l.kind === 'quay' || l.kind === 'lighthouse' || (l.kind === 'boat' && l.detail === 0)), heightAt, s.water, disposables);
  const hb1 = harbourMeshes(s.landmarks.filter((l) => l.kind === 'boat' && l.detail > 0), heightAt, s.water, disposables);
  detail[0].add(hb.group);
  detail[1].add(hb1.group);
  const boats = [...hb.boats, ...hb1.boats];
  return {
    group,
    detail,
    update(t) {
      if (m) m.wheel.rotation.z = -t * 0.9;
      for (const b of boats) {
        b.o.position.y = b.y + Math.sin(t * 1.1 + b.phase) * 0.18;
        b.o.rotation.x = Math.sin(t * 0.9 + b.phase) * 0.04;
      }
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Lower the ground for the water: beaches that slope into the sea, and a
 * river valley with a bed under the surface. `h` is the ground height
 * without water; returns the height with it.
 */
export function carveForWater(w: Water, x: number, z: number, h: number, roadDist: number): number {
  const raw = h;
  const depth = seaDepth(w, x, z);
  if (depth > -400) {
    const target = depth > 0 ? w.seaLevel - 3 - Math.min(depth, 300) * 0.04 : w.seaLevel - 3 + Math.max(0, -depth - 20) * 0.3;
    h = Math.min(h, target + Math.max(0, -depth - 260) * 2);
  }
  const r = riverNear(w, x, z);
  if (r.dist < 260) {
    // A flat floor a little wider than the water (the ground's triangles are tens of metres across), then gentle banks.
    const target = r.level - 1.2 + Math.max(0, r.dist - w.riverW / 2 - 12) * 0.12;
    h = Math.min(h, target + Math.max(0, r.dist - 160) * 2);
  }
  // A tarn: a shallow basin, held in by a low rim so the water never stands above the ground.
  const t = tarnNear(w, x, z);
  if (t && t.inside > -80) {
    if (t.inside > 0) h = t.level - 1.2 - Math.min(t.inside, 40) * 0.06;
    else {
      const f = Math.min(1, -t.inside / 80);
      const ease = f * f * (3 - 2 * f);
      h = t.level + 0.6 + (h - t.level - 0.6) * ease;
    }
  }
  // Roads keep their ground, except where the bridge carries one over the river.
  const b = w.bridge;
  const underBridge = b ? Math.max(0, Math.min(1, 1.6 - Math.hypot(x - b.x, z - b.z) / 25)) : 0;
  const keep = Math.max(0, Math.min(1, 1 - (roadDist - 6) / 14)) * (1 - underBridge);
  return h + (raw - h) * keep;
}

/** Ground you shouldn't scatter trees on: water, its banks and beaches. */
export function wet(w: Water, x: number, z: number): boolean {
  return seaDepth(w, x, z) > -45 || riverNear(w, x, z).dist < w.riverW / 2 + 9 || (tarnNear(w, x, z)?.inside ?? -Infinity) > -8;
}

/** How muddy the ground is here (river banks), 0–1. */
export function bank(w: Water, x: number, z: number): number {
  const d = riverNear(w, x, z).dist - w.riverW / 2;
  return d < 18 ? Math.min(1, (18 - d) / 10) : 0;
}
