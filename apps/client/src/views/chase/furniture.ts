/** What stands by the roads in the 3D view: signposts at junctions, trees, and course furniture. */
import * as THREE from 'three';
import {
  coursesAlong,
  exits,
  findClimbs,
  groundAt,
  legEnds,
  pathPose,
  type Route,
  type RoutePath,
  seededRandom,
  turnsAround,
  type World,
} from '@wattska/core';
import { rising, shadeByHeight } from './shade.ts';
import { type TreeKind, TREE_KINDS } from './country.ts';
import { Ground, MOOR_FROM } from './ground.ts';
import { xorshift } from './random.ts';
import { LIFT, ROAD_W } from './roads.ts';

const TREELINE = 520;

/** Beside a junction, as near as there's room off the asphalt (further out where wide corners fill the middle). */
export function signpostSpot(g: Ground, n: { x: number; z: number }): { x: number; z: number; gap: number } {
  let best = { x: n.x + 8, z: n.z + 8, gap: -1 };
  for (let r = 9; r <= 45 && best.gap < ROAD_W / 2 + 2; r += 3)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = n.x + Math.cos(a) * r;
      const z = n.z + Math.sin(a) * r;
      const gap = Math.min(40, g.roadDistance(x, z));
      if (gap > best.gap) best = { x, z, gap };
    }
  return best;
}

/** Where roads meet: a disc of asphalt over the joins, and a signpost naming the place and the roads out. */
export function junctions(world: World, g: Ground): THREE.Object3D {
  const group = new THREE.Group();
  const asphaltM = new THREE.MeshLambertMaterial({ color: '#4a4f57', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const postMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
  for (const n of world.nodes) {
    const ways = exits(world, n.id);
    if (ways.length < 2) continue;
    const pad = new THREE.Mesh(new THREE.CircleGeometry(ROAD_W / 2 + 0.05, 28), asphaltM);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(n.x, n.ele + LIFT + 0.005, n.z);
    pad.receiveShadow = true;
    group.add(pad);
    if (ways.length < 3) continue;
    // The signpost stands off the corner between two roads, clear of all of them.
    const best = signpostSpot(g, n);
    const y = g.surface?.(best.x, best.z) ?? n.ele;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.2, 0.14), postMat);
    post.position.set(best.x, y + 1.6, best.z);
    post.castShadow = true;
    const label = textSprite(n.name ?? n.id, '#0d1117', '#f5f5f5');
    label.position.set(best.x, y + 3.6, best.z);
    const roads = [...new Set(ways.map((w) => world.roads.find((r) => r.id === w.road)!.name))].join(' · ');
    const sub = textSprite(roads, '#f5f5f5', 'rgba(35,95,55,0.9)');
    sub.scale.multiplyScalar(0.7);
    sub.position.set(best.x, y + 2.9, best.z);
    group.add(post, label, sub);
    if (n.gateTo) {
      // At a gate of the ring road: the courses that set off this way, one to a line.
      const names = ways.filter((w) => !world.roads.find((r) => r.id === w.road)!.ringOf && legEnds(world, w).to !== n.gateTo).flatMap((w) => coursesAlong(world, w).map((c) => c.name));
      names.forEach((name, i) => {
        const s = textSprite(name, '#0d1117', 'rgba(240,180,41,0.92)');
        s.scale.multiplyScalar(0.6);
        s.position.set(best.x, y + 4.5 + (names.length - 1 - i) * 0.55, best.z);
        group.add(s);
      });
    }
  }
  return group;
}

/** A tree: where it stands, its size, a number (0 to 1) its colour and turn come from, its kind, and whether its leaves have turned copper. */
export interface TreeSpot {
  x: number;
  z: number;
  s: number;
  c: number;
  kind: TreeKind;
  copper: boolean;
}

/** How many trees High draws for this much road. */
export const treeTarget = (lengthM: number) => Math.min(12000, Math.round(lengthM * 0.35) + 1500);

/**
 * Where wild trees stand: off the roads and junctions, out of the water, thinning out up high.
 * `more` asks for that many times the usual number: the first ones are the same trees as without
 * it, so a level that draws fewer shows exactly the woods it always did.
 */
export function treeSpots(g: Ground, lengthM: number, seed: number, skip?: (x: number, z: number) => boolean, more = 1): TreeSpot[] {
  // Most trees go where you can see them: within a few hundred metres of the road.
  const want = Math.round(treeTarget(lengthM) * more);
  const rnd = seededRandom(seed ^ 0x5eed);
  const spots: TreeSpot[] = [];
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
    if (!g.wooded(x, z) && rnd() > 0.25) continue;
    const { h, dist } = g.height(x, z);
    if (dist < ROAD_W / 2 + 5 || g.paved(x, z) || g.wet?.(x, z) || skip?.(x, z)) continue;
    // Fewer trees up on the moor, none above the treeline.
    if (h > MOOR_FROM && rnd() < (h - MOOR_FROM) / (TREELINE - MOOR_FROM)) continue;
    const s = 0.7 + rnd() * 0.9;
    spots.push({ x, z, s, c: rnd(), ...g.country.tree(x, z, h, rnd(), rnd()) });
  }
  return spots;
}

/**
 * The trees, standing on the ground as it's drawn. Its big flat pieces cut below the modelled
 * crests, by many metres in places, so the ground mesh has to be built first.
 */
export function trees(spots: TreeSpot[], g: Ground): Trees {
  if (!g.surface) throw new Error('Build the ground mesh before planting trees on it');
  const out = new Trees();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const c = new THREE.Color();
  const leaves = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  for (const kind of TREE_KINDS) {
    const from = spots.flatMap((p, i) => (p.kind === kind ? [i] : []));
    if (!from.length) continue;
    const look = TREES[kind];
    const bark = new THREE.MeshLambertMaterial({ color: look.bark, vertexColors: true, flatShading: true });
    const crowns = new THREE.InstancedMesh(look.crown(), leaves, from.length);
    const trunks = new THREE.InstancedMesh(look.trunk(), bark, from.length);
    const place = new Float32Array(from.length * 16);
    const tint = new Float32Array(from.length * 3);
    crowns.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(from.length * 3), 3);
    from.forEach((n, i) => {
      const p = spots[n]!;
      q.setFromAxisAngle(up, p.c * 6.28);
      m.compose(v.set(p.x, g.surfaceAt(p.x, p.z) - 0.3, p.z), q, sc.set(p.s, p.s * (0.85 + p.c * 0.4), p.s));
      m.toArray(place, i * 16);
      const list = p.copper ? COPPER : look.leaves;
      c.set(list[Math.floor(p.c * list.length)]!).toArray(tint, i * 3);
    });
    // Their shadows come from stand-ins, only for the trees near enough (TreeShadows).
    out.add({ from, spots: from.map((n) => spots[n]!), place, tint, meshes: [crowns, trunks] });
  }
  return out;
}

/** The trees of one kind: which of the world's trees they are (in order), where they stand, and the meshes they're drawn with. */
export interface Stand {
  from: number[];
  spots: TreeSpot[];
  /** A 4×4 matrix and a leaf colour for each. */
  place: Float32Array;
  tint: Float32Array;
  /** Crowns, then trunks. */
  meshes: THREE.InstancedMesh[];
}

/** The trees in sight are picked again after moving this far (m). */
const SIGHT_SLACK = 120;
/** … or turning this far (the cosine): the view is at most some 55° wide to each side, so this leaves room. */
const SIGHT_TURN = Math.cos((25 * Math.PI) / 180);
/** Trunks are thinner than a pixel past this (m). */
const TRUNKS_TO = 1300;

/** All the trees, of which only those the haze doesn't hide are drawn. */
export class Trees {
  readonly group = new THREE.Group();
  readonly stands: Stand[] = [];
  private readonly at = { x: Infinity, z: Infinity, fx: 0, fz: 0, r: 0, count: -1 };

  add(s: Stand): void {
    this.stands.push(s);
    for (const m of s.meshes) {
      // Picked by distance instead.
      m.frustumCulled = false;
      m.count = 0;
    }
    this.group.add(...s.meshes);
  }

  /**
   * Draw those of the world's first `count` trees within `r` metres of (x, z) and not behind the
   * view, which looks along (fx, fz). Once a frame; it only does anything after moving or turning a way.
   */
  see(x: number, z: number, fx: number, fz: number, r: number, count: number): void {
    const a = this.at;
    if (a.count === count && a.r === r && fx * a.fx + fz * a.fz > SIGHT_TURN && (x - a.x) ** 2 + (z - a.z) ** 2 <= SIGHT_SLACK ** 2) return;
    Object.assign(a, { x, z, fx, fz, r, count });
    for (const s of this.stands) {
      const ahead = (reach: number) =>
        within(s.spots, among(s.from, count), x, z, reach + SIGHT_SLACK).filter((i) => (s.spots[i]!.x - x) * fx + (s.spots[i]!.z - z) * fz > -SIGHT_SLACK - 20);
      const [crowns, trunks] = s.meshes;
      const pick = ahead(r);
      fill(crowns!.instanceMatrix, s.place, pick);
      fill(crowns!.instanceColor!, s.tint, pick);
      crowns!.count = pick.length;
      const close = ahead(Math.min(r, TRUNKS_TO));
      fill(trunks!.instanceMatrix, s.place, close);
      trunks!.count = close.length;
    }
  }
}

/** Puts the picked instances' values first in an instanced mesh's buffer. */
export function fill(to: THREE.InstancedBufferAttribute, from: Float32Array, pick: readonly number[]): void {
  const n = to.itemSize;
  const a = to.array as Float32Array;
  for (let k = 0; k < pick.length; k++) {
    const i = pick[k]! * n;
    for (let j = 0; j < n; j++) a[k * n + j] = from[i + j]!;
  }
  to.clearUpdateRanges();
  to.addUpdateRange(0, pick.length * n);
  to.needsUpdate = true;
}

/** The indexes of the points within `r` of (x, z), of the first `count`. */
export function within(spots: readonly { x: number; z: number }[], count: number, x: number, z: number, r: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.min(count, spots.length); i++) {
    const s = spots[i]!;
    if ((s.x - x) ** 2 + (s.z - z) ** 2 < r * r) out.push(i);
  }
  return out;
}

/** How many of a stand's trees are among the world's first `count`. */
export function among(from: readonly number[], count: number): number {
  let lo = 0;
  let hi = from.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (from[mid]! < count) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A crown of rings of corners, [radius, height] from the bottom up, each a little uneven. */
function crown(rings: [number, number][], sides: number, uneven: number): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(rings.map(([r, y]) => new THREE.Vector2(r, y)), sides);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    // By corner and ring, and the same at the seam, where the first and last corners meet.
    const k = Math.floor(i / rings.length) % sides;
    const ring = i % rings.length;
    const f = 1 + uneven * Math.sin(k * 2.4 + ring * 1.9);
    pos.setXYZ(i, pos.getX(i) * f, pos.getY(i) + (ring && ring < rings.length - 1 ? uneven * 1.6 * Math.sin(k * 3.1 + ring) : 0), pos.getZ(i) * f);
  }
  // Light comes from above: the skirts are darker than the top.
  const [low, high] = [rings[0]![1], rings.at(-1)![1]];
  const idx = g.getIndex()!.array;
  const kept: number[] = [];
  const same = (a: number, b: number) => Math.abs(pos.getX(a) - pos.getX(b)) + Math.abs(pos.getY(a) - pos.getY(b)) + Math.abs(pos.getZ(a) - pos.getZ(b)) < 1e-4;
  // At a tip half the triangles have no width.
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i]!, idx[i + 1]!, idx[i + 2]!];
    if (!same(a, b) && !same(b, c) && !same(c, a)) kept.push(a, b, c);
  }
  g.setIndex(kept);
  return shadeByHeight(g, (y) => rising(0.6, 1.15, high - low)(y - low));
}

/** A trunk, in the shade of its crown. */
const trunk = (r: number, h: number) => shadeByHeight(new THREE.CylinderGeometry(r * 0.7, r, h, 5).translate(0, h / 2, 0), () => 0.72);

const COPPER = ['#b07c3a', '#bd8f42', '#a4683a', '#c6a44c', '#98803c'];
const TREES: Record<TreeKind, { crown(): THREE.BufferGeometry; trunk(): THREE.BufferGeometry; leaves: string[]; bark: string }> = {
  round: {
    crown: () => crown([[0.9, 1.9], [2.7, 3.5], [2.3, 5.7], [0, 7.2]], 6, 0.12),
    trunk: () => trunk(0.36, 2.8),
    leaves: ['#4c8a3a', '#5d9a40', '#3f7a38', '#6f9f45', '#578c4a'],
    bark: '#6b4f36',
  },
  fir: {
    crown: () => crown([[0, 2.5], [2.2, 2.5], [0, 8.5]], 6, 0),
    trunk: () => trunk(0.35, 2.6),
    leaves: ['#2f6b3a', '#356f45', '#2a5e36', '#3d7443', '#27563a'],
    bark: '#6b4a2f',
  },
  poplar: {
    crown: () => crown([[0.4, 1.3], [1.15, 3.6], [0.95, 8], [0, 11.6]], 6, 0.08),
    trunk: () => trunk(0.26, 1.8),
    leaves: ['#6f9a3e', '#7ea648', '#648f3c', '#8aac50'],
    bark: '#80705a',
  },
  pine: {
    // A bare trunk with a flat head, as wind and salt leave them.
    crown: () => crown([[0.5, 4.7], [2.8, 5.3], [1.9, 6.8], [0, 7.5]], 6, 0.15),
    trunk: () => trunk(0.3, 5.4),
    leaves: ['#3c6b4c', '#476f44', '#335f45', '#557650'],
    bark: '#8a5a3c',
  },
};

export function textSprite(text: string, colour: string, bg = 'rgba(13,17,23,0.75)'): THREE.Sprite {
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

/** Drawn towards the camera, a little more than the road's own paint, so the tarmac doesn't hide it. */
const ON_ROAD = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 };

/** Not to be taken for the road's own white markings. */
const CHALK_BLUE = '#a6d3fd';

/** A line across the road, between its edge lines: plain and faint, or drawn by hand in chalk. */
function acrossRoad(chalk: boolean): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(ROAD_W - 0.8, chalk ? 0.5 : 0.18).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ color: CHALK_BLUE, ...ON_ROAD, ...(chalk ? { map: chalkTexture() } : { opacity: 0.65 }) });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

/** A chalk line gone over twice by hand: a wavering stroke that catches on the stones, with dust beside it. */
function chalkTexture(): THREE.Texture {
  const W = 2048;
  const H = 160;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const rnd = xorshift(29);
  ctx.fillStyle = '#fff';
  for (const [from, to, y, slant] of [
    [20, W - 60, 76, 6],
    [70, W - 15, 86, -9],
  ] as const) {
    const wave = rnd() * 6;
    for (let x = from; x < to; x += 1.5) {
      const mid = y + (slant * x) / W + 4 * Math.sin(x / 210 + wave) + 2 * Math.sin(x / 67 + wave * 2);
      // Pressed harder in places, and hardly touching in others.
      const press = 0.45 + 0.35 * Math.sin(x / 71 + wave * 3) + 0.3 * Math.sin(x / 23 + wave);
      for (let k = 0; k < 16; k++) {
        if (rnd() > 0.06 + 0.7 * press) continue;
        ctx.globalAlpha = 0.3 + 0.6 * rnd();
        ctx.fillRect(x + rnd() * 3, mid + (rnd() - 0.5) * 40, 2 + rnd() * 3, 1.5 + rnd() * 3);
      }
      if (rnd() < 0.5) {
        ctx.globalAlpha = 0.05 + 0.12 * rnd();
        ctx.fillRect(x, mid + (rnd() + rnd() - 1) * 55, 2, 2);
      }
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Posts and flags show from this far ahead (m): less than a lap of a ring road, so the next lap's don't show on this one. */
export const POST_AHEAD_M = 1200;
export const POST_BEHIND_M = 100;

/**
 * Whether a post or flag `atD` along the ride shows from d. Never one from the other side of where the rider
 * turns round: that's the same road, so the way back's would stand among the way out's, out of order.
 */
export function postShows(route: Route, atD: number, d: number): boolean {
  if (route.turnsBackAtM != null) {
    // Out and back along one road, over and over: all of this way's.
    const back = (x: number) => ((x % route.lengthM) + route.lengthM) % route.lengthM >= route.turnsBackAtM!;
    return back(atD) === back(d);
  }
  if (!route.world) return true;
  if (atD - d >= POST_AHEAD_M || d - atD >= POST_BEHIND_M) return false;
  const { last, next } = turnsAround(route, d);
  return (!last || atD >= last.d) && (!next || atD <= next.d);
}

/** Roadside furniture: km boards, a start/finish arch, flags at climb summits. */
export function furniture(route: Route, path: RoutePath, chalk = false): THREE.Object3D {
  const group = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
  const at = (d: number, side: number) => {
    const p = pathPose(route, path, d);
    const rx = -Math.sin(p.heading);
    const rz = Math.cos(p.heading);
    return { x: p.x + rx * side, z: p.z + rz * side, y: groundAt(route, d), heading: p.heading };
  };
  for (let km = 1; km * 1000 < route.lengthM; km++) {
    const p = at(km * 1000, ROAD_W / 2 + 1.2);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), postMat);
    post.position.set(p.x, p.y + 1.1, p.z);
    const label = textSprite(`${km} km`, '#0d1117', '#f5f5f5');
    label.position.set(p.x, p.y + 2.6, p.z);
    post.userData.atD = label.userData.atD = km * 1000;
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
  // In a world, an arch wherever the course comes round to its start/finish again.
  for (const d of route.lapLinesM ?? [0]) if (d < route.lengthM) arch(d);
  if (route.turnsBackAtM != null) arch(route.turnsBackAtM);
  // A ride road in a world has no finish: its end is just as far as it's planned.
  if (!route.loop && !route.world && !route.lapLinesM) arch(route.lengthM);
  // Timed climbs and sprints: a faint line across the road and a sign beside it, at each end.
  for (const l of route.segmentLines ?? []) {
    const c = at(l.d, 0);
    const line = acrossRoad(chalk);
    line.position.set(c.x, c.y + LIFT + 0.02, c.z);
    // Lying on the slope, or one edge would sink into the road.
    line.rotation.set(0, -c.heading, Math.atan((groundAt(route, l.d + 5) - groundAt(route, Math.max(0, l.d - 5))) / 10), 'YZX');
    const p = at(l.d, ROAD_W / 2 + 1.2);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3, 0.12), postMat);
    post.position.set(p.x, p.y + 1.5, p.z);
    const label = textSprite(l.end ? `Finish: ${l.name}` : l.name, '#ffffff', l.kind === 'climb' ? '#b3261e' : '#1a7f37');
    label.position.set(p.x, p.y + 3.4, p.z);
    for (const o of [line, post, label]) o.userData.atD = l.d;
    group.add(line, post, label);
  }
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
    for (const o of [pole, flag, label]) o.userData.atD = c.endM;
    group.add(pole, flag, label);
  }
  return group;
}

/** Free the geometry, materials and textures under an object. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (x as THREE.MeshBasicMaterial).map?.dispose();
      x.dispose();
    }
  });
}
