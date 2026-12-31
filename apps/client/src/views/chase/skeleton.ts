/** The bike's measurements and where the rider's joints are through a pedal stroke: shared by the plain rider (rider.ts) and the fine one. */
import * as THREE from 'three';

/** Wheel radius (m), a 700c road wheel. */
export const R = 0.34;
/** Thigh and shin length (m). */
const LEG = 0.47;
const UPPER_ARM = 0.3;
const FOREARM = 0.29;
export const CRANK = 0.17;

export const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

// Proportions from a 56 cm race bike (a Trek Emonda's chart): bottom bracket 72 mm below the axles,
// rear axle 404 mm behind it and front axle 580 mm ahead (983 mm wheelbase), reach ~390 mm,
// a 73.5° head tube 145 mm long, and the fork's axle 40 mm ahead of the steering axis.
const bb = V(-0.03, R - 0.072);
const front = V(bb.x + 0.579, R);
const HEAD = (73.5 * Math.PI) / 180;
const headDir = V(-Math.cos(HEAD), Math.sin(HEAD)); // up the head tube
// The steering axis passes 40 mm behind the front axle (at right angles to it).
const axisAtAxle = front.clone().addScaledVector(V(Math.sin(HEAD), Math.cos(HEAD)), -0.04);
const headLow = axisAtAxle.clone().addScaledVector(headDir, 0.37); // fork crown: axle-to-crown 370 mm
const headTop = headLow.clone().addScaledVector(headDir, 0.145);

/** The bike faces +x with y up; +z is the rider's right. */
export const BIKE = {
  bb,
  rear: V(bb.x - 0.404, R),
  front,
  seatTop: V(-0.2, 0.86),
  headLow,
  headTop,
  // The down tube meets the lower half of the head tube, as on a real frame: 25 mm clear of the tyre.
  downTop: headLow.clone().addScaledVector(headDir, 0.065),
  barX: headTop.x + 0.1,
  barY: headTop.y + 0.04,
};

/** Knee or elbow for a two-bone chain from a to b in the bike's side plane; `bend` +1 bends forward/up, -1 back/down. */
function joint(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, bend: 1 | -1): THREE.Vector3 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.min(l1 + l2 - 0.005, Math.max(Math.abs(l1 - l2) + 0.005, Math.hypot(dx, dy)));
  const ang = Math.atan2(dy, dx);
  const k = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
  return V(a.x + Math.cos(ang + bend * k) * l1, a.y + Math.sin(ang + bend * k) * l1, (a.z + b.z) / 2);
}

export interface Arm {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  hand: THREE.Vector3;
}

export interface Leg {
  hip: THREE.Vector3;
  knee: THREE.Vector3;
  ankle: THREE.Vector3;
  pedal: THREE.Vector3;
  /** How far the toes point down (rad). */
  toeDown: number;
  /** A point on the foot, (fx forward, fy up) from the cleat, tilted with it. */
  onFoot(fx: number, fy: number): THREE.Vector3;
}

export interface Body {
  /** Lean of bike and rider about the tyres' contact line (rad). */
  rock: number;
  tuck: number;
  hip: THREE.Vector3;
  shoulders: THREE.Vector3;
  head: THREE.Vector3;
  /** Left, then right. */
  arms: Arm[];
  legs: Leg[];
}

/** Where everything is at a crank angle (rad), sitting or standing, and `tuck` of the way into an aero tuck. */
export function bodyAt(crank: number, standing: boolean, tuck = 0): Body {
  const { barX, barY } = BIKE;
  // Standing: the bike rocks away from the pushing leg, most when that pedal is forward (the left
  // pedal is forward at crank 0, +z is the rider's right); the body leans less.
  const rock = standing ? Math.cos(crank) * 0.1 : 0;
  const sway = -rock * 0.75;
  const t = standing ? 0 : Math.max(0, Math.min(1, tuck));

  // Seated, the shoulders rock a touch with each stroke; tucked, the back goes flat and low.
  const hip = standing ? V(0.04, 1.08, sway * 1.05) : V(-0.19 - t * 0.03, 0.97 - t * 0.01);
  const shoulders = standing ? V(0.42, 1.38, sway * 1.35) : V(0.27 + t * 0.1, 1.3 - t * 0.14, -Math.cos(crank) * 0.012 * (1 - t));
  const nod = standing ? 0 : Math.sin(crank * 2) * 0.006 * (1 - t);
  const head = V(shoulders.x + 0.12 + t * 0.03, shoulders.y + 0.15 - t * 0.05 + nod, shoulders.z);

  const arms: Arm[] = [];
  const legs: Leg[] = [];
  for (let s = 0; s < 2; s++) {
    const side = s ? 1 : -1;
    const shoulder = V(shoulders.x, shoulders.y - 0.03, shoulders.z + side * 0.17);
    // On the hoods, or down in the drops when tucked.
    const hand = V(barX + 0.06 - t * 0.05, barY - 0.03 - t * 0.1, side * 0.21);
    const elbow = joint(shoulder, hand, UPPER_ARM, FOREARM, -1);
    elbow.z = (shoulder.z + hand.z) / 2 + side * 0.04;
    arms.push({ shoulder, elbow, hand });

    const a = crank + s * Math.PI;
    const z = side * 0.11;
    const pedal = V(bb.x + Math.cos(a) * CRANK, bb.y + Math.sin(a) * CRANK, z);
    // Ankling: heel a little down pushing over the top, toes down pulling through the bottom and back.
    const toeDown = 0.15 - 0.2 * Math.cos(a) - 0.08 * Math.sin(a);
    const c = Math.cos(toeDown);
    const sn = Math.sin(toeDown);
    const onFoot = (fx: number, fy: number) => V(pedal.x + fx * c + fy * sn, pedal.y - fx * sn + fy * c, z);
    const ankle = onFoot(-0.06, 0.075);
    const h = V(hip.x, hip.y - 0.03, hip.z + z);
    const knee = joint(h, ankle, LEG, LEG - 0.02, 1);
    knee.z = z + hip.z * 0.5;
    legs.push({ hip: h, knee, ankle, pedal, toeDown, onFoot });
  }
  return { rock, tuck: t, hip, shoulders, head, arms, legs };
}
