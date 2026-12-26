/** What stands by the roads in the 3D view: signposts at junctions, trees, and course furniture. */
import * as THREE from 'three';
import {
  coursesAlong,
  elevationAt,
  exits,
  findClimbs,
  legEnds,
  pathPose,
  type Route,
  type RoutePath,
  seededRandom,
  type World,
} from '@neutron/core';
import { rising, shadeByHeight } from './shade.ts';
import { Ground, MOOR_FROM } from './ground.ts';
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

/** A tree: where it stands, its size, and a number (0 to 1) its colour and turn come from. */
export interface TreeSpot {
  x: number;
  z: number;
  s: number;
  c: number;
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
    spots.push({ x, z, s: 0.7 + rnd() * 0.9, c: rnd() });
  }
  return spots;
}

/**
 * The trees, standing on the ground as it's drawn. Its big flat pieces cut below the modelled
 * crests, by many metres in places, so the ground mesh has to be built first.
 */
export function trees(spots: TreeSpot[], g: Ground): THREE.Object3D {
  if (!g.surface) throw new Error('Build the ground mesh before planting trees on it');
  const crownGeo = new THREE.ConeGeometry(2.2, 6, 6);
  crownGeo.translate(0, 5.5, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 2.6, 5);
  trunkGeo.translate(0, 1.3, 0);
  // Light comes from above: the skirts are darker than the tip, and the trunk stands in their shade.
  shadeByHeight(crownGeo, (y) => rising(0.6, 1.15, 6)(y - 2.5));
  shadeByHeight(trunkGeo, () => 0.72);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), spots.length);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#6b4a2f', vertexColors: true, flatShading: true }), spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const palette = ['#2f6b3a', '#3d7d3f', '#2a5e36', '#4a8a45', '#56783a'].map((c) => new THREE.Color(c));
  spots.forEach((p, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.c * 6.28);
    m.compose(v.set(p.x, g.surfaceAt(p.x, p.z) - 0.3, p.z), q, sc.set(p.s, p.s * (0.85 + p.c * 0.4), p.s));
    crowns.setMatrixAt(i, m);
    trunks.setMatrixAt(i, m);
    crowns.setColorAt(i, palette[Math.floor(p.c * palette.length)]!);
  });
  // Their shadows come from stand-ins, only for the trees near enough (TreeShadows).
  const group = new THREE.Group();
  group.add(crowns, trunks);
  group.userData.total = spots.length;
  return group;
}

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

/** Roadside furniture: km boards, a start/finish arch, flags at climb summits. */
/** Posts and flags show from this far ahead (m): less than a lap of a ring road, so the next lap's don't show on this one. */
export const POST_AHEAD_M = 1200;
export const POST_BEHIND_M = 100;

export function furniture(route: Route, path: RoutePath): THREE.Object3D {
  const group = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
  const at = (d: number, side: number) => {
    const p = pathPose(route, path, d);
    const rx = -Math.sin(p.heading);
    const rz = Math.cos(p.heading);
    return { x: p.x + rx * side, z: p.z + rz * side, y: elevationAt(route, d), heading: p.heading };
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
