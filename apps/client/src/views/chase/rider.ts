/**
 * The rider and bike in the 3D view: a low-poly cyclist built from rounded limbs
 * (cylinders between ball joints) that are re-aimed every frame, on a bike with
 * deep-rim wheels whose spokes turn with the distance ridden. Standing, the bike
 * rocks side to side with the pedal stroke while the body stays more upright.
 *
 * Coordinates: the bike points along +x, y is up, z is across; the wheels touch
 * the ground at y = 0. Ghosts use the same model, see-through in one colour.
 */
import * as THREE from 'three';

export interface Cyclist {
  group: THREE.Group;
  /** Crank angle (rad), whether standing, and distance ridden (m, turns the wheels). */
  pose(crank: number, standing: boolean, distanceM?: number): void;
  dispose(): void;
}

export interface CyclistLook {
  jersey: string;
  /** See-through, one colour, no small details (ghost riders). */
  ghost?: boolean;
}

/** Wheel radius (m), a 700c road wheel. */
const R = 0.34;
/** Thigh and shin length (m). */
const LEG = 0.47;
const UPPER_ARM = 0.3;
const FOREARM = 0.29;

// Shared unit shapes, stretched per part. Marked shared so teardown leaves them for the next scene.
const shared = <T extends THREE.BufferGeometry>(g: T): T => {
  g.userData.shared = true;
  return g;
};
/** A unit-length round limb along +x, closed at both ends (an open end showed as a hole from behind). */
const LIMB = shared(new THREE.CylinderGeometry(1, 1, 1, 8, 1, false).rotateZ(-Math.PI / 2).translate(0.5, 0, 0));
/** The torso: wider at the shoulder end (+x). */
const TORSO = shared(new THREE.CylinderGeometry(1, 0.78, 1, 10, 1, false).rotateZ(-Math.PI / 2).translate(0.5, 0, 0));
const BALL = shared(new THREE.IcosahedronGeometry(1, 1));
const DOME = shared(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2));
const BOX = shared(new THREE.BoxGeometry(1, 1, 1));
const TYRE = shared(new THREE.TorusGeometry(R - 0.014, 0.024, 6, 28));
/** The rim's deep section, seen side-on. */
const RIM = shared(new THREE.RingGeometry(R - 0.075, R - 0.03, 28, 1));
const SPOKES = shared(spokes());

function spokes(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const len = R - 0.08;
    const s = new THREE.BoxGeometry(len, 0.006, 0.006).translate(len / 2, 0, (i % 2 ? 1 : -1) * 0.012);
    s.rotateZ(a);
    parts.push(s);
  }
  const hub = new THREE.CylinderGeometry(0.025, 0.025, 0.07, 8).rotateX(Math.PI / 2);
  parts.push(hub);
  // Merge by hand (keeps the bundle free of the examples' BufferGeometryUtils).
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  let base = 0;
  for (const p of parts) {
    const pa = p.attributes.position!;
    const na = p.attributes.normal!;
    for (let i = 0; i < pa.count; i++) {
      pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      nor.push(na.getX(i), na.getY(i), na.getZ(i));
    }
    if (p.index) for (let i = 0; i < p.index.count; i++) idx.push(base + p.index.getX(i));
    base += pa.count;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

/** Knee or elbow for a two-bone chain from a to b in the bike's side plane; `bend` +1 bends forward/up, -1 back/down. */
function joint(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, bend: 1 | -1): THREE.Vector3 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.min(l1 + l2 - 0.005, Math.max(Math.abs(l1 - l2) + 0.005, Math.hypot(dx, dy)));
  const ang = Math.atan2(dy, dx);
  const k = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
  return V(a.x + Math.cos(ang + bend * k) * l1, a.y + Math.sin(ang + bend * k) * l1, (a.z + b.z) / 2);
}

export function makeCyclist(look: CyclistLook): Cyclist {
  const ghost = !!look.ghost;
  const group = new THREE.Group();
  group.rotation.order = 'YZX';
  // Everything rocks together about the tyres' contact line when standing.
  const rig = new THREE.Group();
  group.add(rig);

  const mats: THREE.Material[] = [];
  const mat = (c: string, flat = false) => {
    const m = new THREE.MeshLambertMaterial({
      color: ghost ? look.jersey : c,
      flatShading: flat,
      transparent: ghost,
      opacity: ghost ? 0.5 : 1,
      depthWrite: !ghost,
    });
    mats.push(m);
    return m;
  };
  const jerseyM = mat(look.jersey);
  const shortsM = mat('#1d2127');
  const skinM = mat('#e3b98f');
  const helmetM = mat('#f4f5f6');
  const darkM = mat('#15181c');
  const frameM = mat('#2e3540', true);
  const rimM = mat('#4a525c');
  const tyreM = mat('#1b1f24');
  const steelM = mat('#9aa3ad');

  const add = (geo: THREE.BufferGeometry, m: THREE.Material, shadow = true, parent: THREE.Object3D = rig) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = shadow && !ghost;
    parent.add(mesh);
    return mesh;
  };
  /** A round part from a to b, `r` thick (or `r` high and `w` wide). */
  const limb = (m: THREE.Material, r: number, w = r, geo: THREE.BufferGeometry = LIMB, shadow = true) => {
    const b = add(geo, m, shadow);
    return (a: THREE.Vector3Like, c: THREE.Vector3Like) => {
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const dz = c.z - a.z;
      b.position.set(a.x, a.y, a.z);
      b.scale.set(Math.hypot(dx, dy, dz), r, w);
      b.rotation.set(0, Math.atan2(-dz, dx), Math.atan2(dy, Math.hypot(dx, dz)), 'YZX');
    };
  };
  const ball = (m: THREE.Material, rx: number, ry = rx, rz = rx, shadow = true) => {
    const b = add(BALL, m, shadow);
    b.scale.set(rx, ry, rz);
    return b;
  };

  // ---- bike
  const rear = V(-0.5, R);
  const front = V(0.5, R);
  const bb = V(-0.03, 0.29);
  const seatTop = V(-0.2, 0.86);
  const headTop = V(0.4, 0.84);
  const headLow = V(0.44, 0.7);
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number) => limb(frameM, r)(a, b);
  tube(bb, seatTop, 0.02);
  tube(bb, headLow, 0.024);
  tube(seatTop, headTop, 0.018);
  tube(headLow, headTop, 0.024);
  for (const z of [-0.05, 0.05]) {
    tube(V(rear.x, rear.y, z), V(bb.x, bb.y, z * 0.5), 0.012);
    tube(V(rear.x, rear.y, z), V(seatTop.x + 0.03, seatTop.y - 0.08, z * 0.4), 0.011);
    tube(V(front.x, front.y, z), V(headLow.x, headLow.y, z * 0.4), 0.014);
  }
  const saddle = add(BOX, darkM);
  saddle.scale.set(0.26, 0.035, 0.09);
  saddle.position.set(seatTop.x - 0.02, seatTop.y + 0.035, 0);
  // Stem and bars with drops.
  const barX = headTop.x + 0.1;
  const barY = headTop.y + 0.04;
  limb(frameM, 0.016)(headTop, V(barX, barY, 0));
  limb(darkM, 0.014, 0.014, LIMB, false)(V(barX, barY, -0.21), V(barX, barY, 0.21));
  for (const z of [-0.21, 0.21]) {
    limb(darkM, 0.014, 0.014, LIMB, false)(V(barX, barY, z), V(barX + 0.07, barY - 0.06, z));
    limb(darkM, 0.014, 0.014, LIMB, false)(V(barX + 0.07, barY - 0.06, z), V(barX + 0.01, barY - 0.13, z));
  }
  const wheels: THREE.Group[] = [];
  for (const c of [rear, front]) {
    const w = new THREE.Group();
    w.position.copy(c);
    rig.add(w);
    add(TYRE, tyreM, true, w);
    if (!ghost) {
      const rim = add(RIM, rimM, true, w);
      (rim.material as THREE.MeshLambertMaterial).side = THREE.DoubleSide;
      add(SPOKES, steelM, false, w);
    }
    wheels.push(w);
  }
  // Cranks stay thin dark bars (a bright crank flashed under the foot every turn).
  const cranks = [limb(tyreM, 0.012, 0.012, LIMB), limb(tyreM, 0.012, 0.012, LIMB)];

  // ---- rider
  const pelvis = ball(shortsM, 0.13, 0.11, 0.19);
  const torso = limb(jerseyM, 0.13, 0.18, TORSO);
  const neck = limb(skinM, 0.045);
  const head = ball(skinM, 0.095, 0.105, 0.09);
  const helmet = add(DOME, helmetM);
  helmet.scale.set(0.15, 0.11, 0.125);
  const glasses = ghost ? null : add(BOX, darkM, false);
  glasses?.scale.set(0.03, 0.035, 0.16);
  const shoulders = [ball(jerseyM, 0.075), ball(jerseyM, 0.075)];
  const upperArms = [limb(jerseyM, 0.055), limb(jerseyM, 0.055)];
  const elbows = [ball(skinM, 0.045), ball(skinM, 0.045)];
  const forearms = [limb(skinM, 0.042), limb(skinM, 0.042)];
  const hands = [ball(darkM, 0.045, 0.04, 0.04), ball(darkM, 0.045, 0.04, 0.04)];
  // Each thigh starts in a ball of shorts, so its top never shows past the pelvis on the upstroke.
  const hips = [ball(shortsM, 0.085), ball(shortsM, 0.085)];
  const thighs = [limb(shortsM, 0.078), limb(shortsM, 0.078)];
  const knees = [ball(skinM, 0.058), ball(skinM, 0.058)];
  const shins = [limb(skinM, 0.052), limb(skinM, 0.052)];
  const shoes = ghost ? [] : [add(BOX, darkM, false), add(BOX, darkM, false)];
  for (const s of shoes) s.scale.set(0.22, 0.07, 0.085);

  const pose = (crank: number, standing: boolean, distanceM = 0) => {
    for (const w of wheels) w.rotation.z = -distanceM / R;
    // Standing: the bike rocks away from the pushing leg; the body leans less.
    const rock = standing ? Math.sin(crank) * 0.1 : 0;
    rig.rotation.x = rock;
    const sway = -rock * 0.75;

    const hip = standing ? V(0.04, 1.08, sway * 1.05) : V(-0.19, 0.97);
    const shoulderMid = standing ? V(0.42, 1.38, sway * 1.35) : V(0.27, 1.3);
    pelvis.position.copy(hip);
    torso(hip, shoulderMid);
    const headC = V(shoulderMid.x + 0.12, shoulderMid.y + 0.15, shoulderMid.z);
    neck(V(shoulderMid.x, shoulderMid.y + 0.02, shoulderMid.z), headC);
    head.position.copy(headC);
    helmet.position.set(headC.x - 0.01, headC.y + 0.02, headC.z);
    helmet.rotation.z = -0.25;
    glasses?.position.set(headC.x + 0.085, headC.y - 0.005, headC.z);

    for (let s = 0; s < 2; s++) {
      const side = s ? 1 : -1;
      const sh = V(shoulderMid.x, shoulderMid.y - 0.03, shoulderMid.z + side * 0.17);
      const hand = V(barX + 0.06, barY - 0.03, side * 0.21);
      const el = joint(sh, hand, UPPER_ARM, FOREARM, -1);
      el.z = (sh.z + hand.z) / 2 + side * 0.04;
      shoulders[s]!.position.copy(sh);
      upperArms[s]!(sh, el);
      elbows[s]!.position.copy(el);
      forearms[s]!(el, hand);
      hands[s]!.position.copy(hand);

      const a = crank + s * Math.PI;
      const z = side * 0.11;
      const pedal = V(bb.x + Math.cos(a) * 0.17, bb.y + Math.sin(a) * 0.17, z);
      cranks[s]!(V(bb.x, bb.y, z), pedal);
      const h = V(hip.x, hip.y - 0.03, hip.z + z);
      const knee = joint(h, pedal, LEG, LEG, 1);
      knee.z = z + hip.z * 0.5;
      hips[s]!.position.copy(h);
      thighs[s]!(h, knee);
      knees[s]!.position.copy(knee);
      shins[s]!(knee, V(pedal.x, pedal.y + 0.04, z));
      const shoe = shoes[s];
      if (shoe) shoe.position.set(pedal.x + 0.04, pedal.y + 0.04, z);
    }
  };
  pose(0, false);
  return {
    group,
    pose,
    dispose: () => {
      for (const m of mats) m.dispose();
    },
  };
}
