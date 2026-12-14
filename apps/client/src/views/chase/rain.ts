/**
 * Light rain: short falling streaks in a box round the camera, wrapping as they
 * fall out of it or the camera moves on, so a fixed number of drops is always
 * about. One draw call; the streaks lean a little with the wind.
 */
import * as THREE from 'three';

const BOX = { x: 70, y: 32, z: 70 };
/** Fall speed (m/s), streak length (m), and the wind's push sideways (m/s). */
const FALL = 9;
const STREAK = 0.55;
const WIND = { x: 1.2, z: 0.6 };

export class Rain {
  readonly object: THREE.LineSegments;
  private drops: Float32Array;
  private pos: THREE.BufferAttribute;
  private mat: THREE.LineBasicMaterial;
  private count: number;

  constructor(count = 1600) {
    this.count = count;
    // Each drop's place in the box (0–1 on each axis); drawn as a segment from it, up-wind.
    this.drops = new Float32Array(count * 3);
    for (let i = 0; i < this.drops.length; i++) this.drops[i] = Math.random();
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(count * 6), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    this.mat = new THREE.LineBasicMaterial({ color: '#d4dbe2', transparent: true, opacity: 0.4, depthWrite: false });
    this.object = new THREE.LineSegments(geo, this.mat);
    this.object.frustumCulled = false;
  }

  /** How heavy (0 none, 1 light rain): fewer, fainter streaks when lighter. */
  set amount(a: number) {
    this.object.visible = a > 0.01;
    this.mat.opacity = 0.4 * Math.min(1, a);
    this.object.geometry.setDrawRange(0, Math.round(this.count * Math.min(1, a)) * 2);
  }

  /** Let the rain fall for `dt` seconds round the camera at (cx, cy, cz). */
  update(dt: number, cx: number, cy: number, cz: number): void {
    if (!this.object.visible) return;
    const d = this.drops;
    const p = this.pos.array as Float32Array;
    const fy = (FALL * dt) / BOX.y;
    const fx = (WIND.x * dt) / BOX.x;
    const fz = (WIND.z * dt) / BOX.z;
    // Streak direction: along the drop's motion.
    const len = Math.hypot(FALL, WIND.x, WIND.z);
    const sx = (WIND.x / len) * STREAK;
    const sy = (-FALL / len) * STREAK;
    const sz = (WIND.z / len) * STREAK;
    // The box is fixed to the world grid, wrapped round the camera, so drops don't slide with it.
    const ox = cx - BOX.x / 2;
    const oy = cy - BOX.y / 2;
    const oz = cz - BOX.z / 2;
    const wrap = (v: number) => v - Math.floor(v);
    for (let i = 0, j = 0; i < d.length; i += 3, j += 6) {
      d[i] = wrap(d[i]! + fx);
      d[i + 1] = wrap(d[i + 1]! - fy);
      d[i + 2] = wrap(d[i + 2]! + fz);
      const x = ox + wrap(d[i]! - ox / BOX.x) * BOX.x;
      const y = oy + wrap(d[i + 1]! - oy / BOX.y) * BOX.y;
      const z = oz + wrap(d[i + 2]! - oz / BOX.z) * BOX.z;
      p[j] = x;
      p[j + 1] = y;
      p[j + 2] = z;
      p[j + 3] = x - sx;
      p[j + 4] = y - sy;
      p[j + 5] = z - sz;
    }
    this.pos.needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.mat.dispose();
  }
}
