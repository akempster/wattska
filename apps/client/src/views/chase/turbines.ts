/**
 * Wind turbines: a small wind farm or two on the highest open ground, well away
 * from the roads, so they turn slowly on the skyline as you ride. Each rotor faces
 * into the wind and turns a little faster when the weather's up. Fogged like the
 * rest of the world, so the far ones stand pale in the haze.
 */
import * as THREE from 'three';
import { xorshift } from './random.ts';

/** The way the wind blows (unit x, z): towards here. Rain streaks lean this way too. */
export const WIND_DIR = { x: 0.894, z: 0.447 };

/** Tower height (m) and blade length (m), about a 2 MW onshore turbine. */
const TOWER = 70;
const BLADE = 36;
/** Spacing in a row, and how far from any road (m). */
const SPACING = 280;
const ROAD_CLEAR = 320;
/** Rotor turn rate (rad/s) in a steady breeze: ~13 rpm. */
const SPIN = 1.35;

export interface TurbineSite {
  x: number;
  z: number;
}

export interface TurbineOptions {
  seed: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  height: (x: number, z: number) => number;
  /** Distance to the nearest road, up to `maxR` (Infinity beyond). */
  roadDist: (x: number, z: number, maxR: number) => number;
  /** Ground nothing should stand on (water, buildings…). */
  skip: (x: number, z: number) => boolean;
}

/**
 * Where the turbines stand: rows across the wind on the highest clear ground, up to
 * two farms at least 2.5 km apart. Pure (no Three.js objects), so it can be tested.
 */
export function turbineSites(o: TurbineOptions): TurbineSite[] {
  const ok = (x: number, z: number) =>
    x > o.bounds.minX + 150 && x < o.bounds.maxX - 150 && z > o.bounds.minZ + 150 && z < o.bounds.maxZ - 150 && !o.skip(x, z) && o.roadDist(x, z, ROAD_CLEAR + 10) >= ROAD_CLEAR;
  const rand = xorshift(o.seed * 40503 + 17);
  const step = 160;
  const spots: { x: number; z: number; h: number }[] = [];
  for (let x = o.bounds.minX + 200; x < o.bounds.maxX - 200; x += step)
    for (let z = o.bounds.minZ + 200; z < o.bounds.maxZ - 200; z += step) {
      const jx = x + (rand() - 0.5) * step * 0.6;
      const jz = z + (rand() - 0.5) * step * 0.6;
      if (ok(jx, jz)) spots.push({ x: jx, z: jz, h: o.height(jx, jz) });
    }
  spots.sort((a, b) => b.h - a.h);
  // Rows run across the wind.
  const ax = -WIND_DIR.z;
  const az = WIND_DIR.x;
  const sites: TurbineSite[] = [];
  const farms: { x: number; z: number }[] = [];
  for (const s of spots) {
    if (farms.length >= 2) break;
    if (farms.some((f) => (f.x - s.x) ** 2 + (f.z - s.z) ** 2 < 2500 ** 2)) continue;
    const row: TurbineSite[] = [{ x: s.x, z: s.z }];
    for (let k = 1; k <= 4 && row.length < 6; k++)
      for (const side of [1, -1]) {
        const x = s.x + ax * SPACING * k * side + (rand() - 0.5) * 60;
        const z = s.z + az * SPACING * k * side + (rand() - 0.5) * 60;
        if (row.length < 6 && ok(x, z) && o.height(x, z) > s.h - 60) row.push({ x, z });
      }
    if (row.length < 3) continue;
    farms.push(s);
    sites.push(...row);
  }
  return sites;
}

export interface Turbines {
  group: THREE.Group;
  /** Turn the rotors; `wind` 1 is a steady breeze. */
  update(dt: number, wind: number): void;
  dispose(): void;
}

export function turbines(sites: TurbineSite[], height: (x: number, z: number) => number): Turbines {
  const group = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: '#eef1f3', flatShading: true });
  const tower = new THREE.CylinderGeometry(1.4, 2.4, TOWER, 8).translate(0, TOWER / 2, 0);
  const nacelle = new THREE.BoxGeometry(3.4, 3.4, 9).translate(0, 0, -2.5);
  const hub = new THREE.ConeGeometry(1.5, 3.2, 8).rotateX(Math.PI / 2).translate(0, 0, 3.2);
  // A blade along +y from the hub: wide near the root, tapering to the tip, a little twisted flat.
  const blade = new THREE.BufferGeometry();
  {
    const w0 = 1.6;
    const w1 = 0.35;
    const t = 0.3;
    // prettier-ignore
    const p = [
      -w0 / 2, 1, t, w0 / 2, 1, t, w1 / 2, BLADE, t, -w1 / 2, BLADE, t,
      -w0 / 2, 1, -t, w0 / 2, 1, -t, w1 / 2, BLADE, -t, -w1 / 2, BLADE, -t,
    ];
    // prettier-ignore
    const idx = [0, 1, 2, 0, 2, 3, 5, 4, 7, 5, 7, 6, 1, 5, 6, 1, 6, 2, 4, 0, 3, 4, 3, 7];
    blade.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    blade.setIndex(idx);
    blade.computeVertexNormals();
  }
  const rotors: { o: THREE.Object3D; phase: number }[] = [];
  const yaw = Math.atan2(-WIND_DIR.x, -WIND_DIR.z); // the rotor (+z) faces into the wind
  for (const s of sites) {
    const t = new THREE.Group();
    t.position.set(s.x, height(s.x, s.z) - 1, s.z);
    t.add(new THREE.Mesh(tower, white));
    const head = new THREE.Group();
    head.position.y = TOWER;
    head.rotation.y = yaw + (Math.sin(s.x * 0.01) * 0.08);
    head.add(new THREE.Mesh(nacelle, white), new THREE.Mesh(hub, white));
    const rotor = new THREE.Group();
    rotor.position.z = 2.6;
    for (let k = 0; k < 3; k++) {
      const b = new THREE.Mesh(blade, white);
      b.rotation.z = (k * Math.PI * 2) / 3;
      rotor.add(b);
    }
    const phase = (s.x * 0.37 + s.z * 0.11) % (Math.PI * 2);
    rotor.rotation.z = phase;
    head.add(rotor);
    t.add(head);
    rotors.push({ o: rotor, phase: 0.9 + 0.2 * Math.sin(phase * 3) });
    group.add(t);
  }
  return {
    group,
    update(dt, wind) {
      for (const r of rotors) r.o.rotation.z -= dt * SPIN * wind * r.phase;
    },
    dispose() {
      for (const g of [tower, nacelle, hub, blade]) g.dispose();
      white.dispose();
    },
  };
}
