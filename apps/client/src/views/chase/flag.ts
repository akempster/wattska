/**
 * A flag at the summit: on a pole beside the road at the highest point of a route
 * that climbs, streaming downwind and rippling. The cloth is a strip of quads moved
 * in the vertex shader, so it costs nothing on the CPU.
 */
import * as THREE from 'three';
import { addMist } from './mist.ts';
import { WIND_DIR } from './turbines.ts';

/** A route must climb at least this much (m) for its top to get a flag. */
export const SUMMIT_MIN_CLIMB = 60;
const POLE = 7;
const CLOTH_W = 2.6;
const CLOTH_H = 1.6;

export interface RoadPoints {
  x: ArrayLike<number>;
  z: ArrayLike<number>;
  ele: ArrayLike<number>;
}

/**
 * Where the flag goes: beside the highest road point, `side` metres off the centre line,
 * on whichever side has room. Null when the roads hardly climb.
 */
export function summitSpot(lines: RoadPoints[], side: number, roadDist: (x: number, z: number) => number): { x: number; z: number } | null {
  let best: { l: RoadPoints; i: number } | null = null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const l of lines)
    for (let i = 0; i < l.ele.length; i++) {
      const e = l.ele[i]!;
      lo = Math.min(lo, e);
      if (e > hi) {
        hi = e;
        best = { l, i };
      }
    }
  if (!best || hi - lo < SUMMIT_MIN_CLIMB) return null;
  const { l, i } = best;
  const a = Math.max(0, i - 2);
  const b = Math.min(l.x.length - 1, i + 2);
  const dx = l.x[b]! - l.x[a]!;
  const dz = l.z[b]! - l.z[a]!;
  const len = Math.hypot(dx, dz) || 1;
  for (const s of [1, -1]) {
    const x = l.x[i]! + (-dz / len) * side * s;
    const z = l.z[i]! + (dx / len) * side * s;
    if (roadDist(x, z) > side - 1) return { x, z };
  }
  return null;
}

export interface SummitFlag {
  group: THREE.Group;
  update(t: number, wind: number): void;
  dispose(): void;
}

export function summitFlag(x: number, y: number, z: number, colour = '#c8372d'): SummitFlag {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  const pole = new THREE.CylinderGeometry(0.05, 0.07, POLE, 6).translate(0, POLE / 2, 0);
  const poleMat = new THREE.MeshLambertMaterial({ color: '#d9d9d6' });
  const p = new THREE.Mesh(pole, poleMat);
  p.castShadow = true;
  group.add(p);
  // The cloth runs along +x from the pole; turned so +x points downwind.
  const cloth = new THREE.PlaneGeometry(CLOTH_W, CLOTH_H, 14, 3).translate(CLOTH_W / 2, POLE - CLOTH_H / 2 - 0.1, 0);
  const uniforms = { uTime: { value: 0 }, uWind: { value: 1 } };
  const clothMat = new THREE.MeshLambertMaterial({ color: colour, side: THREE.DoubleSide });
  clothMat.onBeforeCompile = (sh) => {
    addMist(sh);
    sh.uniforms.uTime = uniforms.uTime;
    sh.uniforms.uWind = uniforms.uWind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float u = position.x / ${CLOTH_W.toFixed(2)};
        // Ripples run out along the cloth, growing towards the free end; it droops a little in a light wind.
        float w = sin(u * 7.0 - uTime * (6.0 + 3.0 * uWind)) + 0.4 * sin(u * 13.0 - uTime * 11.0 + position.y * 2.0);
        transformed.z += w * u * 0.22 * (0.6 + 0.4 * uWind);
        transformed.y -= u * u * 0.35 / (0.5 + uWind);
        transformed.x -= abs(w) * u * 0.05;`,
      );
  };
  const c = new THREE.Mesh(cloth, clothMat);
  c.castShadow = true;
  c.rotation.y = Math.atan2(-WIND_DIR.z, WIND_DIR.x);
  group.add(c);
  return {
    group,
    update(t, wind) {
      uniforms.uTime.value = t;
      uniforms.uWind.value = wind;
    },
    dispose() {
      pole.dispose();
      cloth.dispose();
      poleMat.dispose();
      clothMat.dispose();
    },
  };
}
