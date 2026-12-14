/**
 * Birds: a few loose flocks crossing the sky ahead, flapping in bursts and gliding
 * between, and a couple of buzzards circling high on still wings. They live round
 * the camera: a flock that drifts too far off is sent back in somewhere ahead. Dark
 * silhouettes, two instanced meshes (left and right wings), so a few dozen birds cost
 * two draw calls. In rain they keep their heads down: none fly.
 */
import * as THREE from 'three';
import { xorshift } from './random.ts';

interface Bird {
  /** Offset from the flock's centre (m), and its own wobble. */
  ox: number;
  oy: number;
  oz: number;
  phase: number;
  /** Wingspan (m). */
  span: number;
}

interface Flock {
  x: number;
  y: number;
  z: number;
  heading: number;
  turn: number;
  speed: number;
  /** Height above the ground (m). */
  alt: number;
  birds: Bird[];
  /** A buzzard: circles round (cx, cz) at radius r. */
  soar?: { cx: number; cz: number; r: number; angle: number };
}

const FLOCKS = 3;
const BUZZARDS = 2;
/** Flocks are brought back once this far from the camera (m), to somewhere this far ahead. */
const RANGE = 450;
const SPAWN = [90, 240] as const;
const FORWARD = new THREE.Vector3(0, 0, 1);

export class Birds {
  readonly group = new THREE.Group();
  private left: THREE.InstancedMesh;
  private right: THREE.InstancedMesh;
  private flocks: Flock[] = [];
  private rand: () => number;
  private t = 0;
  private geo: THREE.BufferGeometry[];
  private mat: THREE.Material;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private qf = new THREE.Quaternion();
  private qw = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();

  constructor(seed: number) {
    this.rand = xorshift(seed * 69069 + 5);
    // One wing, along +x from the body, swept back a little; the left is its mirror. Forward is +z.
    const wing = (side: number) => {
      const g = new THREE.BufferGeometry();
      // A wing, and half the body (a thin upright diamond, so a bird seen side-on isn't a line).
      // prettier-ignore
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0, 0.16, 0, 0, -0.14, side * 0.5, 0, -0.12,
        0, 0, 0.16, side * 0.5, 0, -0.12, side * 0.42, 0, 0.02,
        0, 0, 0.3, 0, 0.05 * side, 0.05, 0, 0, -0.3,
      ], 3));
      return g;
    };
    this.geo = [wing(-1), wing(1)];
    this.mat = new THREE.MeshBasicMaterial({ color: '#202226', side: THREE.DoubleSide });
    let n = 0;
    for (let f = 0; f < FLOCKS + BUZZARDS; f++) {
      const buzzard = f >= FLOCKS;
      const count = buzzard ? 1 : 6 + Math.floor(this.rand() * 9);
      const birds: Bird[] = [];
      for (let i = 0; i < count; i++)
        birds.push({
          ox: buzzard ? 0 : (this.rand() - 0.5) * 40,
          oy: buzzard ? 0 : (this.rand() - 0.5) * 8,
          oz: buzzard ? 0 : (this.rand() - 0.5) * 30,
          phase: this.rand() * 100,
          span: buzzard ? 1.7 + this.rand() * 0.3 : 1.2 + this.rand() * 0.4,
        });
      n += count;
      this.flocks.push({ x: 0, y: 0, z: 0, heading: 0, turn: 0, speed: buzzard ? 0 : 10 + this.rand() * 4, alt: 0, birds, ...(buzzard ? { soar: { cx: 0, cz: 0, r: 0, angle: 0 } } : {}) });
    }
    this.left = new THREE.InstancedMesh(this.geo[0]!, this.mat, n);
    this.right = new THREE.InstancedMesh(this.geo[1]!, this.mat, n);
    for (const m of [this.left, this.right]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    this.group.add(this.left, this.right);
  }

  private place(f: Flock, cam: THREE.Vector3, ahead: THREE.Vector3, first: boolean): void {
    // Somewhere in front (on the first go, anywhere round), crossing the view.
    const a = Math.atan2(ahead.x, ahead.z) + (first ? (this.rand() - 0.5) * 2.4 : (this.rand() - 0.5) * 1.3);
    const d = SPAWN[0] + this.rand() * (SPAWN[1] - SPAWN[0]);
    f.x = cam.x + Math.sin(a) * d;
    f.z = cam.z + Math.cos(a) * d;
    f.heading = a + Math.PI / 2 + (this.rand() < 0.5 ? Math.PI : 0) + (this.rand() - 0.5) * 0.8;
    f.turn = 0;
    f.y = NaN;
    f.alt = f.soar ? 70 + this.rand() * 50 : 30 + this.rand() * 40;
    if (f.soar) {
      f.soar.cx = f.x;
      f.soar.cz = f.z;
      f.soar.r = 45 + this.rand() * 50;
      f.soar.angle = this.rand() * Math.PI * 2;
    }
  }

  /**
   * Fly on for `dt` s round the camera at `cam` looking along `ahead` (only x, z used).
   * `ground` gives the height below; `rain` 0–1 grounds them.
   */
  update(dt: number, cam: THREE.Vector3, ahead: THREE.Vector3, ground: (x: number, z: number) => number, rain: number): void {
    const first = this.t === 0;
    this.t += dt;
    this.group.visible = rain < 0.4;
    if (!this.group.visible) return;
    let i = 0;
    for (const f of this.flocks) {
      if (first || (f.x - cam.x) ** 2 + (f.z - cam.z) ** 2 > RANGE * RANGE) this.place(f, cam, ahead, first);
      if (f.soar) {
        // Slow circles that drift downwind.
        f.soar.angle += (dt * 9) / f.soar.r;
        f.soar.cx += dt * 1.5;
        f.x = f.soar.cx + Math.cos(f.soar.angle) * f.soar.r;
        f.z = f.soar.cz + Math.sin(f.soar.angle) * f.soar.r;
        f.heading = -f.soar.angle;
      } else {
        // A wandering course: the turn rate drifts.
        f.turn += (this.rand() - 0.5) * dt * 0.25;
        f.turn = Math.max(-0.12, Math.min(0.12, f.turn * (1 - dt * 0.2)));
        f.heading += f.turn * dt;
        f.x += Math.sin(f.heading) * f.speed * dt;
        f.z += Math.cos(f.heading) * f.speed * dt;
      }
      // Follow the lie of the land below, slowly (and not down into a valley out of sight).
      const target = Math.max(ground(f.x, f.z), cam.y - 30) + f.alt;
      f.y = Number.isNaN(f.y) ? target : f.y + (target - f.y) * Math.min(1, dt * 0.5);
      const c = Math.cos(f.heading);
      const s = Math.sin(f.heading);
      for (const b of f.birds) {
        const tt = this.t + b.phase;
        // Flap in bursts, glide between; buzzards barely flap at all.
        const flapping = f.soar ? Math.sin(tt * 0.13) > 0.97 : Math.sin(tt * 0.45) > -0.3;
        const flap = flapping ? 0.15 + Math.sin(tt * (f.soar ? 5 : 10)) * 0.6 : 0.28;
        const wx = b.ox + Math.sin(tt * 0.3) * 2;
        const wz = b.oz + Math.cos(tt * 0.23) * 2;
        const x = f.x + wx * c + wz * s;
        const z = f.z - wx * s + wz * c;
        const y = f.y + b.oy + Math.sin(tt * 0.5) * 0.8;
        // Bank into the turn (buzzards lean into their circle).
        const bank = f.soar ? 0.35 : -f.turn * 2;
        this.v.set(x, y, z);
        this.s.setScalar(b.span);
        this.e.set(0, f.heading, bank, 'YXZ');
        this.q.setFromEuler(this.e);
        this.m.compose(this.v, this.qw.copy(this.q).multiply(this.qf.setFromAxisAngle(FORWARD, flap)), this.s);
        this.right.setMatrixAt(i, this.m);
        this.m.compose(this.v, this.qw.copy(this.q).multiply(this.qf.setFromAxisAngle(FORWARD, -flap)), this.s);
        this.left.setMatrixAt(i, this.m);
        i++;
      }
    }
    this.left.instanceMatrix.needsUpdate = true;
    this.right.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.geo) g.dispose();
    this.mat.dispose();
  }
}
