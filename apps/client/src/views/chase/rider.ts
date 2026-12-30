/**
 * The rider and bike in the 3D view: a low-poly cyclist built from rounded limbs
 * (cylinders between ball joints) that are re-aimed every frame, on a bike with
 * deep-rim wheels whose spokes turn with the distance ridden. Standing, the bike
 * rocks side to side with the pedal stroke while the body stays more upright.
 * Feet tilt through the stroke (heel down over the top, toes down at the back),
 * the shoulders and head move a little with each pedal stroke, and on a fast
 * descent, freewheeling, the rider tucks low with hands in the drops.
 *
 * Coordinates: the bike points along +x, y is up, z is across; the wheels touch
 * the ground at y = 0. Ghosts use the same model, see-through in one colour.
 */
import * as THREE from 'three';
import { riderLook, type RiderLook } from '@wattska/core';

export interface Cyclist {
  group: THREE.Group;
  /**
   * Crank angle (rad), whether standing, distance ridden (m, turns the wheels),
   * and how far into an aero tuck (0 = on the hoods, 1 = low in the drops).
   */
  pose(crank: number, standing: boolean, distanceM?: number, tuck?: number): void;
  dispose(): void;
}

export interface CyclistLook extends Partial<RiderLook> {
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
// The tyre's outside edge is the wheel radius, so it sits on the road rather than in it.
const TYRE = shared(new THREE.TorusGeometry(R - 0.024, 0.024, 6, 28));
/** The rim's section, seen side-on, by how deep it is. */
const RIMS = {
  shallow: shared(new THREE.RingGeometry(R - 0.052, R - 0.03, 28, 1)),
  deep: shared(new THREE.RingGeometry(R - 0.075, R - 0.03, 28, 1)),
  deeper: shared(new THREE.RingGeometry(R - 0.125, R - 0.03, 28, 1)),
  disc: shared(new THREE.CircleGeometry(R - 0.03, 28)),
};
const SPOKES = shared(spokes());
const RING = shared(new THREE.TorusGeometry(0.1, 0.008, 4, 24));
const COG = shared(new THREE.CylinderGeometry(0.04, 0.04, 0.012, 12).rotateX(Math.PI / 2));
const BOTTLE = shared(new THREE.CylinderGeometry(0.034, 0.034, 1, 10).translate(0, 0.5, 0));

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

export function makeCyclist(given: CyclistLook): Cyclist {
  const look = { ...riderLook({}), ...given };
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
  const trimM = mat(look.trimColour || look.jersey);
  const sleeveM = look.trim === 'sleeves' ? trimM : jerseyM;
  const shortsM = mat(look.shorts);
  const skinM = mat('#e3b98f');
  const helmetM = mat(look.helmet);
  const shoeM = mat(look.shoes);
  const tapeM = mat(look.tape);
  const darkM = mat('#15181c');
  const frameM = mat(look.frame, true);
  const rimM = mat(look.rim);
  const tyreM = mat('#1b1f24');
  const steelM = mat('#9aa3ad');
  const sockM = mat('#f2f3f5');
  const bottleM = mat('#e8eaed');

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
  // Proportions from a 56 cm race bike (a Trek Emonda's chart): bottom bracket 72 mm below the axles,
  // rear axle 404 mm behind it and front axle 580 mm ahead (983 mm wheelbase), reach ~390 mm,
  // a 73.5° head tube 145 mm long, and the fork's axle 40 mm ahead of the steering axis.
  const bb = V(-0.03, R - 0.072);
  const rear = V(bb.x - 0.404, R);
  const front = V(bb.x + 0.579, R);
  const seatTop = V(-0.2, 0.86);
  const HEAD = (73.5 * Math.PI) / 180;
  const headDir = V(-Math.cos(HEAD), Math.sin(HEAD)); // up the head tube
  // The steering axis passes 40 mm behind the front axle (at right angles to it).
  const axisAtAxle = front.clone().addScaledVector(V(Math.sin(HEAD), Math.cos(HEAD)), -0.04);
  const headLow = axisAtAxle.clone().addScaledVector(headDir, 0.37); // fork crown: axle-to-crown 370 mm
  const headTop = headLow.clone().addScaledVector(headDir, 0.145);
  // The down tube meets the lower half of the head tube, as on a real frame: 25 mm clear of the tyre.
  const downTop = headLow.clone().addScaledVector(headDir, 0.065);
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number) => limb(frameM, r)(a, b);
  tube(bb, seatTop, 0.02);
  tube(bb, downTop, 0.024);
  tube(seatTop, headTop, 0.018);
  tube(headLow, headTop, 0.024);
  for (const z of [-0.05, 0.05]) {
    tube(V(rear.x, rear.y, z), V(bb.x, bb.y, z * 0.5), 0.012);
    tube(V(rear.x, rear.y, z), V(seatTop.x + 0.03, seatTop.y - 0.08, z * 0.4), 0.011);
    // Straight fork blades from the crown out to the axle (that's the fork's offset).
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
    limb(tapeM, 0.016, 0.016, LIMB, false)(V(barX, barY, z), V(barX + 0.07, barY - 0.06, z));
    limb(tapeM, 0.016, 0.016, LIMB, false)(V(barX + 0.07, barY - 0.06, z), V(barX + 0.01, barY - 0.13, z));
  }
  const wheels: THREE.Group[] = [];
  for (const c of [rear, front]) {
    const w = new THREE.Group();
    w.position.copy(c);
    rig.add(w);
    add(TYRE, tyreM, true, w);
    if (!ghost) {
      // A disc is only ever the back wheel; the front one that goes with it is extra deep.
      const disc = look.wheels === 'disc' && c === rear;
      add(disc ? RIMS.disc : RIMS[look.wheels === 'disc' ? 'deeper' : look.wheels], rimM, true, w);
      rimM.side = THREE.DoubleSide;
      if (!disc) add(SPOKES, steelM, false, w);
    }
    wheels.push(w);
  }
  // Cranks stay thin dark bars (a bright crank flashed under the foot every turn).
  const cranks = [limb(tyreM, 0.012, 0.012, LIMB), limb(tyreM, 0.012, 0.012, LIMB)];
  const pedals = ghost ? [] : [add(BOX, darkM, false), add(BOX, darkM, false)];
  for (const p of pedals) p.scale.set(0.09, 0.018, 0.07);
  if (!ghost) {
    // Drivetrain on the right: chainring, a cog at the back, and the chain's two runs between them.
    const dz = 0.075;
    const ring = add(RING, steelM, false);
    ring.position.set(bb.x, bb.y, dz);
    const cog = add(COG, steelM, false);
    cog.position.set(rear.x, rear.y, dz);
    limb(darkM, 0.006, 0.006, LIMB, false)(V(bb.x, bb.y + 0.1, dz), V(rear.x, rear.y + 0.04, dz));
    limb(darkM, 0.006, 0.006, LIMB, false)(V(bb.x, bb.y - 0.1, dz), V(rear.x, rear.y - 0.04, dz));
    // Seatpost, and a bottle in its cage on the down tube.
    limb(steelM, 0.014)(seatTop, V(seatTop.x - 0.015, seatTop.y + 0.03, 0));
    const bottle = add(BOTTLE, bottleM);
    const along = (t: number) => bb.clone().lerp(downTop, t);
    const base = along(0.3);
    const tip = along(0.62);
    bottle.position.set(base.x - 0.03, base.y + 0.045, 0);
    bottle.scale.set(1, Math.hypot(tip.x - base.x, tip.y - base.y), 1);
    bottle.rotation.z = Math.atan2(tip.x - base.x, tip.y - base.y) * -1;
  }

  // ---- rider
  const pelvis = ball(shortsM, 0.13, 0.11, 0.19);
  const torso = limb(jerseyM, 0.13, 0.18, TORSO);
  // A band round the chest, just proud of the jersey.
  const band = look.trim === 'band' && !ghost ? limb(trimM, 0.131, 0.181, LIMB, false) : null;
  const neck = limb(skinM, 0.045);
  const head = ball(skinM, 0.095, 0.105, 0.09);
  const helmet = add(DOME, helmetM);
  helmet.scale.set(0.15, 0.11, 0.125);
  const glasses = ghost ? null : add(BOX, darkM, false);
  glasses?.scale.set(0.03, 0.035, 0.16);
  const shoulders = [ball(sleeveM, 0.075), ball(sleeveM, 0.075)];
  const upperArms = [limb(sleeveM, 0.055), limb(sleeveM, 0.055)];
  const elbows = [ball(skinM, 0.045), ball(skinM, 0.045)];
  const forearms = [limb(skinM, 0.042), limb(skinM, 0.042)];
  const hands = [ball(darkM, 0.045, 0.04, 0.04), ball(darkM, 0.045, 0.04, 0.04)];
  // Each thigh starts in a ball of shorts, so its top never shows past the pelvis on the upstroke.
  const hips = [ball(shortsM, 0.085), ball(shortsM, 0.085)];
  const thighs = [limb(shortsM, 0.078), limb(shortsM, 0.078)];
  const knees = [ball(skinM, 0.058), ball(skinM, 0.058)];
  const shins = [limb(skinM, 0.052), limb(skinM, 0.052)];
  const socks = ghost ? [] : [limb(sockM, 0.055, 0.055, LIMB, false), limb(sockM, 0.055, 0.055, LIMB, false)];
  const shoes = ghost ? [] : [add(BOX, shoeM, false), add(BOX, shoeM, false)];
  for (const s of shoes) s.scale.set(0.22, 0.07, 0.085);

  const pose = (crank: number, standing: boolean, distanceM = 0, tuck = 0) => {
    for (const w of wheels) w.rotation.z = -distanceM / R;
    // Standing: the bike rocks away from the pushing leg, most when that pedal is forward (the left
    // pedal is forward at crank 0, +z is the rider's right); the body leans less.
    const rock = standing ? Math.cos(crank) * 0.1 : 0;
    rig.rotation.x = rock;
    const sway = -rock * 0.75;
    const t = standing ? 0 : Math.max(0, Math.min(1, tuck));

    // Seated, the shoulders rock a touch with each stroke; tucked, the back goes flat and low.
    const hip = standing ? V(0.04, 1.08, sway * 1.05) : V(-0.19 - t * 0.03, 0.97 - t * 0.01);
    const shoulderMid = standing
      ? V(0.42, 1.38, sway * 1.35)
      : V(0.27 + t * 0.1, 1.3 - t * 0.14, -Math.cos(crank) * 0.012 * (1 - t));
    pelvis.position.copy(hip);
    torso(hip, shoulderMid);
    band?.(hip.clone().lerp(shoulderMid, 0.52), hip.clone().lerp(shoulderMid, 0.74));
    const nod = standing ? 0 : Math.sin(crank * 2) * 0.006 * (1 - t);
    const headC = V(shoulderMid.x + 0.12 + t * 0.03, shoulderMid.y + 0.15 - t * 0.05 + nod, shoulderMid.z);
    neck(V(shoulderMid.x, shoulderMid.y + 0.02, shoulderMid.z), headC);
    head.position.copy(headC);
    helmet.position.set(headC.x - 0.01, headC.y + 0.02, headC.z);
    helmet.rotation.z = -0.25;
    glasses?.position.set(headC.x + 0.085, headC.y - 0.005, headC.z);

    for (let s = 0; s < 2; s++) {
      const side = s ? 1 : -1;
      const sh = V(shoulderMid.x, shoulderMid.y - 0.03, shoulderMid.z + side * 0.17);
      // On the hoods, or down in the drops when tucked.
      const hand = V(barX + 0.06 - t * 0.05, barY - 0.03 - t * 0.1, side * 0.21);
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
      const pd = pedals[s];
      if (pd) pd.position.set(pedal.x, pedal.y, z + side * 0.02);
      // Ankling: heel a little down pushing over the top, toes down pulling through the bottom and back.
      const toeDown = 0.15 - 0.2 * Math.cos(a) - 0.08 * Math.sin(a);
      const c = Math.cos(toeDown);
      const sn = Math.sin(toeDown);
      /** A point on the foot, (fx forward, fy up) from the cleat, tilted with it. */
      const onFoot = (fx: number, fy: number) => V(pedal.x + fx * c + fy * sn, pedal.y - fx * sn + fy * c, z);
      const ankle = onFoot(-0.06, 0.075);
      const h = V(hip.x, hip.y - 0.03, hip.z + z);
      const knee = joint(h, ankle, LEG, LEG - 0.02, 1);
      knee.z = z + hip.z * 0.5;
      hips[s]!.position.copy(h);
      thighs[s]!(h, knee);
      knees[s]!.position.copy(knee);
      shins[s]!(knee, ankle);
      socks[s]?.(ankle, ankle.clone().lerp(knee, 0.22));
      const shoe = shoes[s];
      if (shoe) {
        shoe.position.copy(onFoot(0.02, 0.035));
        shoe.rotation.z = -toeDown;
      }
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
