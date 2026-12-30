/** The fine rider: one smooth body in creased cloth, bending with every stroke, on the fine bike. */
import * as THREE from 'three';
import type { RiderLook } from '@wattska/core';
import type { Cyclist } from '../rider.ts';
import { bodyAt, V, type Body } from '../skeleton.ts';
import { Bike } from './bike.ts';
import { Kit } from './kit.ts';
import { along, Loft, tube, type Ring } from './loft.ts';

type Keys = readonly (readonly [number, number])[];
interface Shape {
  under: Keys;
  over: Keys;
  side: Keys;
}

// Sizes along each part, from its start (0) to its end (1), in metres.
const TORSO: Shape = {
  under: [[0, 0.098], [0.25, 0.1], [0.6, 0.118], [0.8, 0.1], [0.92, 0.066], [1, 0.053]],
  over: [[0, 0.088], [0.25, 0.086], [0.6, 0.108], [0.8, 0.096], [0.92, 0.07], [1, 0.053]],
  side: [[0, 0.152], [0.22, 0.142], [0.62, 0.172], [0.8, 0.172], [0.92, 0.105], [1, 0.056]],
};
const SEAT: Shape = {
  under: [[0, 0.01], [0.14, 0.055], [0.4, 0.09], [0.62, 0.09], [0.8, 0.07], [1, 0.06]],
  over: [[0, 0.01], [0.14, 0.07], [0.4, 0.098], [0.62, 0.084], [0.8, 0.066], [1, 0.05]],
  side: [[0, 0.02], [0.14, 0.105], [0.4, 0.158], [0.62, 0.148], [0.8, 0.12], [1, 0.1]],
};
/** Along the leg: hip 0, knee 0.51, ankle 1. */
const LEG: Shape = {
  under: [[0, 0.085], [0.2, 0.084], [0.42, 0.055], [0.5, 0.05], [0.56, 0.052], [0.68, 0.064], [0.85, 0.036], [0.95, 0.031], [1, 0.034]],
  over: [[0, 0.088], [0.2, 0.09], [0.42, 0.062], [0.5, 0.054], [0.56, 0.046], [0.68, 0.044], [0.85, 0.033], [0.95, 0.029], [1, 0.032]],
  side: [[0, 0.082], [0.2, 0.079], [0.42, 0.056], [0.5, 0.053], [0.56, 0.049], [0.68, 0.054], [0.85, 0.034], [0.95, 0.029], [1, 0.032]],
};
/** Along the arm: shoulder 0, elbow 0.51, wrist 1. */
const ARM: Shape = {
  under: [[0, 0.056], [0.25, 0.047], [0.46, 0.037], [0.52, 0.038], [0.65, 0.041], [1, 0.023]],
  over: [[0, 0.062], [0.25, 0.046], [0.46, 0.037], [0.52, 0.038], [0.65, 0.039], [1, 0.022]],
  side: [[0, 0.056], [0.25, 0.043], [0.46, 0.036], [0.52, 0.037], [0.65, 0.041], [1, 0.029]],
};
const HEM = 0.4;
const CUFF = 0.44;

/** A point along two bones, `t` 0 to 1 by length, the joint between them rounded off. */
function bend(a: THREE.Vector3, j: THREE.Vector3, b: THREE.Vector3, t: number, soft: number): THREE.Vector3 {
  const l1 = a.distanceTo(j);
  const l2 = j.distanceTo(b);
  const d = t * (l1 + l2) - l1;
  if (d < -soft) return a.clone().lerp(j, (d + l1) / l1);
  if (d > soft) return j.clone().lerp(b, d / l2);
  const k = (d + soft) / (2 * soft);
  const p = j.clone().lerp(a, soft / l1);
  const q = j.clone().lerp(b, soft / l2);
  return p.multiplyScalar((1 - k) ** 2).addScaledVector(j, 2 * k * (1 - k)).addScaledVector(q, k * k);
}

const ring = (s: Shape, t: number, p: THREE.Vector3, grow = 0, roll = 0): Ring => ({ p, under: along(s.under, t) + grow, over: along(s.over, t) + grow, side: along(s.side, t) + grow, roll });

/** Rings along a limb from `from` to `to`; `grow` is how far cloth stands off it, its `edge` (first ring or last) turned in. */
function limb(s: Shape, at: (t: number) => THREE.Vector3, from: number, to: number, n: number, grow = 0, edge: 'first' | 'last' = 'last'): Ring[] {
  const rings = Array.from({ length: grow ? n - 1 : n }, (_, i) => {
    const t = from + ((to - from) * i) / ((grow ? n - 1 : n) - 1);
    return ring(s, t, at(t), grow);
  });
  if (!grow) return rings;
  const inner = (t: number) => ring(s, t, at(t), -0.004);
  return edge === 'last' ? [...rings, inner(to)] : [inner(from), ...rings];
}

/** The same rings, coming from nothing round to full size over the first few. */
function rounded(rings: Ring[], n: number): Ring[] {
  return rings.map((r, i) => {
    const k = i >= n ? 1 : Math.sqrt(1 - (1 - (i + 0.02) / n) ** 2);
    return { ...r, under: r.under * k, over: r.over * k, side: r.side * k };
  });
}

/** Three pockets with something in them, shoulder blades, and the hollow of the spine between. */
const jerseyShape = (u: number, v: number) => {
  const back = Math.abs(u - 0.5);
  const pockets = back < 0.15 ? along([[0, 0], [0.06, 0.1], [0.24, 0.12], [0.31, 0], [1, 0]], v) * (0.65 + 0.35 * Math.abs(Math.cos((back / 0.048) * Math.PI * 0.5))) : 0;
  const blades = along([[0, 0], [0.5, 0], [0.68, 1], [0.82, 0], [1, 0]], v) * (0.05 * Math.exp(-(((back - 0.09) / 0.045) ** 2)) - 0.035 * Math.exp(-((back / 0.03) ** 2)));
  return pockets + blades;
};

/** The helmet's outside, for a direction from its middle: longer behind, its edge higher over the ears. */
function shellAt(x: number, y: number, z: number, out = 1): THREE.Vector3 {
  const back = x < 0 ? 1 - 0.12 * x : 1;
  const lift = 0.16 * Math.exp(-((x / 0.4) ** 2)) * along([[-0.1, 1], [0.35, 0]], y);
  return V(x * 0.142 * back * out, (y * out + lift) * 0.112, z * 0.103 * out * (x < 0 ? 1 - 0.12 * x * x : 1));
}

function helmetShell(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 72, 40, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Ridges between the rows of vents.
    const ridge = 0.018 * Math.cos((z / 0.26) * Math.PI * 2 + Math.PI) * along([[0.15, 0], [0.5, 1]], y);
    pos.setXYZ(i, ...shellAt(x, y, z, 1 + ridge).toArray());
  }
  g.computeVertexNormals();
  return g;
}

/** Its vents: rows of long dark slots from front to back. */
function helmetVents(): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let r = -2; r <= 2; r++)
    for (const [a, b] of r % 2 ? [[-0.86, -0.5], [-0.38, 0.12], [0.24, 0.72]] : [[-0.9, -0.62], [-0.48, -0.08], [0.04, 0.46], [0.56, 0.86]]) {
      const pts = Array.from({ length: 7 }, (_, i) => {
        const x = a! + ((b! - a!) * i) / 6;
        const z = r * 0.26 * (1 - 0.3 * x * x);
        const y = Math.sqrt(Math.max(0, 1 - x * x - z * z));
        return shellAt(x, y, z, 0.982);
      });
      out.push(tube(pts, (t) => [0.0035, 0.0085 * Math.sin(Math.PI * (0.08 + 0.84 * t)) ** 0.6], { rings: 16, around: 12 }));
    }
  return out;
}

/** One curved lens, deepest in front and cut away under the nose. */
function lensShape(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 0.95, 1, 48, 6, true, Math.PI / 2 - 1.2, 2.4);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const side = Math.min(1, Math.abs(z) / 0.93);
    const y = pos.getY(i);
    const h = y > 0 ? 0.044 * (1 - 0.35 * side ** 4) : 0.05 * (1 - 0.7 * side ** 3) * (1 - 0.45 * Math.exp(-((z / 0.16) ** 2)));
    pos.setXYZ(i, pos.getX(i) * 0.104 + 0.006, y * h + 0.004, z * 0.088);
  }
  g.computeVertexNormals();
  return g;
}

/** A head facing +x: a rounded skull, narrower at the jaw, with a nose, brow and chin. */
function headShape(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 48, 40);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const lump = (x: number, y: number, z: number, cx: number, cy: number, cz: number, r: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / (r * r));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const low = Math.max(0, -y);
    let px = x * 0.097;
    const py = y * 0.122;
    let pz = z * 0.077 * (1 - 0.34 * low * low);
    if (x < 0) px *= 1 - 0.38 * low;
    px += 0.03 * lump(x, y, z, 1, -0.2, 0, 0.2) + 0.012 * lump(x, y, z, 1, -0.05, 0, 0.13);
    px += 0.012 * lump(x, y, z, 0.62, -0.82, 0, 0.3) + 0.007 * lump(x, y, z, 0.86, -0.52, 0, 0.18);
    px -= 0.007 * (lump(x, y, z, 0.88, 0.02, 0.38, 0.2) + lump(x, y, z, 0.88, 0.02, -0.38, 0.2));
    pz += Math.sign(z) * 0.012 * lump(x, y, Math.abs(z), 0, -0.12, 1, 0.16);
    pos.setXYZ(i, px, py, pz);
  }
  g.computeVertexNormals();
  return g;
}

export class FineCyclist implements Cyclist {
  readonly group = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly kit: Kit;
  private readonly bike: Bike;
  private readonly torso = new Loft(34, 40, jerseyShape);
  private readonly seat = new Loft(16, 32);
  private readonly shorts = [new Loft(24, 28), new Loft(24, 28)];
  private readonly legs = [new Loft(34, 24, calf), new Loft(34, 24, calf)];
  private readonly socks = [new Loft(14, 20), new Loft(14, 20)];
  private readonly sleeves = [new Loft(28, 24), new Loft(28, 24)];
  private readonly arms = [new Loft(24, 20), new Loft(24, 20)];
  private readonly neck = new Loft(8, 20);
  private readonly head = new THREE.Group();
  private readonly hands = [new THREE.Group(), new THREE.Group()];
  private readonly shoes = [new THREE.Group(), new THREE.Group()];

  constructor(look: RiderLook) {
    const kit = (this.kit = new Kit(look));
    this.group.rotation.order = 'YZX';
    this.group.add(this.rig);
    this.bike = new Bike(kit, look);
    this.rig.add(this.bike.group);
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D = this.rig) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = mesh.receiveShadow = true;
      // The bending parts change shape all the time, and the rider is always in view.
      mesh.frustumCulled = false;
      to.add(mesh);
      return mesh;
    };
    add(this.torso.geo, kit.jersey);
    add(this.seat.geo, kit.shorts);
    add(this.neck.geo, kit.skin);
    for (let s = 0; s < 2; s++) {
      add(this.shorts[s]!.geo, kit.legs);
      add(this.legs[s]!.geo, kit.skin);
      add(this.socks[s]!.geo, kit.sock);
      add(this.sleeves[s]!.geo, kit.sleeve);
      add(this.arms[s]!.geo, kit.skin);
      this.makeShoe(add, this.shoes[s]!);
      this.makeHand(add, this.hands[s]!, s ? 1 : -1);
    }
    this.rig.add(this.head, ...this.hands, ...this.shoes);
    this.makeHead(add);
    this.pose(0, false);
  }

  private makeHead(add: (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D) => THREE.Mesh): void {
    const { kit, head } = this;
    add(headShape(), kit.skin, head);
    const shell = add(helmetShell(), kit.helmet, head);
    shell.position.set(-0.01, 0.042, 0);
    shell.rotation.z = -0.03;
    for (const v of helmetVents()) add(v, kit.black, shell);
    // The dark lining, its edge showing below the shell.
    const lining = add(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.118, 0.094, 0.088), kit.glove, head);
    lining.position.set(-0.008, 0.038, 0);
    lining.rotation.z = -0.03;
    const hair = add(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.104, 0.112, 0.081), kit.hair, head);
    hair.position.set(-0.006, 0.004, 0);
    hair.rotation.z = 0.5;
    // Wraparound glasses, and their arms back to the ears.
    add(lensShape(), kit.lens, head).castShadow = false;
    for (const s of [-1, 1]) {
      add(tube([V(0.062, 0.012, s * 0.066), V(0.02, 0.012, s * 0.08), V(-0.022, 0.006, s * 0.081)], () => [0.004, 0.0016]), kit.black, head);
      add(tube([V(0.03, 0.03, s * 0.084), V(0.012, -0.05, s * 0.074), V(0.03, -0.114, s * 0.022)], () => [0.005, 0.0014]), kit.black, head);
      add(tube([V(-0.055, 0.03, s * 0.08), V(-0.02, -0.03, s * 0.079), V(0.01, -0.06, s * 0.072)], () => [0.005, 0.0014]), kit.black, head);
    }
  }

  /** A shoe lying along +x with the cleat at the origin. */
  private makeShoe(add: (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D) => THREE.Mesh, to: THREE.Group): void {
    const { kit } = this;
    const n = 24;
    const rings = (grow: number): Ring[] =>
      Array.from({ length: n }, (_, i) => {
        const t = i / (n - 1);
        const end = Math.sqrt(Math.max(0.0001, 1 - Math.abs(2 * t - 1) ** 7));
        const top = along([[0, 0.05], [0.25, 0.088], [0.42, 0.08], [0.7, 0.05], [1, 0.028]], t);
        const h = grow ? 0.006 : (top * (0.55 + 0.45 * end)) / 2;
        return { p: V(-0.116 + 0.238 * t, grow ? 0.013 : 0.014 + h), under: h * (grow ? end : 1) * (t === 0 || t === 1 ? 0.1 : 1), over: h * (t === 0 || t === 1 ? 0.1 : 1), side: (along([[0, 0.028], [0.3, 0.033], [0.68, 0.046], [0.9, 0.037], [1, 0.024]], t) + grow) * end };
      });
    add(new Loft(n, 24).set(rings(0)).geo, kit.shoe, to);
    add(new Loft(n, 20).set(rings(0.002)).geo, kit.sole, to);
    // Closures across the top.
    for (const [x, y] of [[-0.012, 0.09], [0.035, 0.066]] as const) add(new THREE.CylinderGeometry(0.0095, 0.0105, 0.008, 16).rotateZ(-0.45).translate(x, y - 0.004, 0), kit.black, to);
  }

  /** A gloved hand round a bar that runs along x: the palm on top, fingers down the outside and under, the thumb inside. */
  private makeHand(add: (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D) => THREE.Mesh, to: THREE.Group, s: 1 | -1): void {
    const { kit } = this;
    add(tube([V(-0.058, 0.02, 0), V(-0.02, 0.027, s * 0.004), V(0.036, 0.021, s * 0.008)], (t) => [along([[0, 0.02], [0.5, 0.017], [1, 0.012]], t), along([[0, 0.026], [0.6, 0.036], [1, 0.03]], t)], { round: 0.014, around: 20 }), kit.glove, to);
    for (let i = 0; i < 4; i++) {
      const x = -0.012 + i * 0.0185;
      const r = 0.0092 - Math.abs(i - 1.6) * 0.0004;
      const knuckle = V(x, 0.02, s * 0.024);
      const mid = V(x + 0.004, -0.004, s * 0.03);
      const tip = V(x + 0.003, -0.02, s * 0.008);
      add(tube([V(x, 0.028, s * 0.006), knuckle, mid], () => [r, r], { round: 0.006, around: 12 }), kit.glove, to);
      add(tube([mid.clone().lerp(knuckle, 0.2), mid, V(x + 0.004, -0.017, s * 0.022), tip], () => [r * 0.88, r * 0.88], { round: 0.006, around: 12 }), kit.skin, to);
    }
    add(tube([V(-0.03, 0.02, -s * 0.014), V(0.004, 0.008, -s * 0.026), V(0.034, -0.004, -s * 0.022)], (t) => [0.0125 - 0.003 * t, 0.0115 - 0.003 * t], { round: 0.008, around: 12 }), kit.glove, to);
  }

  reflect(sky: THREE.Texture | null): void {
    this.kit.reflect(sky);
  }

  pose(crank: number, standing: boolean, distanceM = 0, tuck = 0): void {
    const b: Body = bodyAt(crank, standing, tuck);
    this.rig.rotation.x = b.rock;
    this.bike.pose(crank, b.legs, distanceM);
    // The hip on the side pushing down drops with it, and the shoulders answer the other way.
    const push = Math.sin(crank);
    const hipRoll = push * (standing ? 0.075 : 0.04) * (1 - b.tuck * 0.5);
    const chestRoll = -push * (standing ? 0.05 : 0.022) * (1 - b.tuck);

    // The back: up from the saddle, rounding over to the neck.
    const { hip, shoulders } = b;
    const top = V(shoulders.x + 0.045, shoulders.y + 0.05 - b.tuck * 0.012, shoulders.z);
    const low = V(hip.x - 0.015, hip.y - 0.005, hip.z);
    const mid = low.clone().lerp(top, 0.5).add(V(-0.03, 0.042 + b.tuck * 0.006));
    const spine = new THREE.QuadraticBezierCurve3(low, mid.multiplyScalar(2).addScaledVector(low, -0.5).addScaledVector(top, -0.5), top);
    const roll = (t: number) => hipRoll + (chestRoll - hipRoll) * along([[0, 0], [0.2, 0.1], [0.8, 1], [1, 1]], t);
    this.torso.set(
      Array.from({ length: 34 }, (_, i) => {
        const t = Math.max(0, (i - 1) / 32);
        return ring(TORSO, t, spine.getPoint(0.1 + t * 0.9), i ? 0 : -0.012, roll(t));
      }),
    );
    // The seat of the shorts, from the saddle up under the jersey.
    const dir = spine.getTangent(0.05);
    const tail = low.clone().addScaledVector(dir, -0.105).add(V(-0.012, 0.018));
    this.seat.set(
      Array.from({ length: 16 }, (_, i) => {
        const t = i / 15;
        return ring(SEAT, t, tail.clone().lerp(spine.getPoint(0.22), t), 0, hipRoll);
      }),
    );
    this.neck.set(
      Array.from({ length: 8 }, (_, i) => {
        const t = i / 7;
        const p = V(top.x - 0.03, top.y - 0.025, top.z).lerp(V(b.head.x - 0.022, b.head.y - 0.045, b.head.z), t);
        return { p, under: 0.046, over: 0.047, side: 0.05 };
      }),
    );
    this.head.position.copy(b.head);
    this.head.rotation.set(-b.rock * 0.6, 0, standing ? -0.1 : -0.06);

    for (let s = 0; s < 2; s++) {
      const side = s ? 1 : -1;
      const arm = b.arms[s]!;
      const grip = V(arm.hand.x + 0.045 - b.tuck * 0.045, arm.hand.y + 0.034 - b.tuck * 0.004, arm.hand.z - side * 0.005);
      const hand = this.hands[s]!;
      hand.position.copy(grip);
      hand.rotation.set(0, 0, 0.12 - b.tuck * 0.1);
      const wrist = V(grip.x - 0.05, grip.y + 0.015, grip.z);
      const shoulder = V(arm.shoulder.x - 0.004, arm.shoulder.y + 0.018 - side * chestRoll * 0.17, arm.shoulder.z - side * 0.022);
      const atArm = (t: number) => bend(shoulder, arm.elbow, wrist, t, 0.055);
      // The sleeve grows out of the chest and curves over the shoulder.
      const inside = spine.getPoint(0.84);
      inside.z += side * 0.06;
      const over = new THREE.QuadraticBezierCurve3(inside, V(shoulder.x - 0.004, shoulder.y + 0.014, shoulder.z + side * 0.006), atArm(0.12));
      const cap = (t: number) => (t < 0.12 ? over.getPoint((t + 0.12) / 0.24) : atArm(t));
      this.sleeves[s]!.set(rounded(limb(ARM, cap, -0.12, CUFF, 28, 0.0045), 9));
      this.arms[s]!.set(limb(ARM, atArm, CUFF - 0.06, 1, 24));

      const leg = b.legs[s]!;
      const a = crank + s * Math.PI;
      const h = V(leg.hip.x, leg.hip.y + 0.004 - side * hipRoll * 0.11, leg.hip.z - side * 0.022);
      // Knees come in a touch over the top of the stroke and out again as the leg comes up.
      const knee = V(leg.knee.x, leg.knee.y, leg.knee.z - side * (0.014 + 0.008 * Math.cos(a)));
      const ankle = leg.onFoot(-0.066, 0.092);
      const atLeg = (t: number) => bend(h, knee, ankle, t, 0.075);
      // The thigh begins as a ball in the hip, so nothing shows when it lifts.
      const up = h.clone().sub(knee).normalize();
      const inHip = (t: number) => (t < 0 ? h.clone().addScaledVector(up, -t * 0.9) : atLeg(t));
      this.shorts[s]!.set(rounded(limb(LEG, inHip, -0.09, HEM, 24, 0.005), 7));
      this.legs[s]!.set(limb(LEG, atLeg, HEM - 0.05, 1, 34));
      // The sock carries on down into the shoe.
      const heel = leg.onFoot(-0.062, 0.04);
      const inShoe = (t: number) => (t > 1 ? ankle.clone().lerp(heel, (t - 1) / 0.06) : atLeg(t));
      this.socks[s]!.set(limb(LEG, inShoe, 0.83, 1.06, 14, 0.003, 'first'));
      const shoe = this.shoes[s]!;
      shoe.position.copy(leg.pedal);
      shoe.position.z += side * 0.012;
      shoe.rotation.z = -leg.toeDown;
    }
  }

  dispose(): void {
    this.bike.dispose();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.kit.dispose();
  }
}

/** The two heads of the calf, and the kneecap in front. */
function calf(u: number, v: number): number {
  const front = Math.abs(u - 0.5);
  const cap = 0.09 * Math.exp(-(((v - 0.25) / 0.05) ** 2) - (front / 0.13) ** 2);
  const heads = 0.06 * Math.exp(-(((v - 0.52) / 0.1) ** 2)) * Math.max(0, -Math.cos(u * Math.PI * 4) + 0.3);
  return cap + heads;
}
