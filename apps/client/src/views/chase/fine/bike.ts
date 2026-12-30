/** The fine bike: shaped carbon tubes, wheels with real spokes, and a chain that runs. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RiderLook } from '@wattska/core';
import { BIKE, CRANK, R, V, type Leg } from '../skeleton.ts';
import type { Kit } from './kit.ts';
import { along, Loft, tube, type Ring } from './loft.ts';

const { bb, rear, front, seatTop, headLow, headTop, downTop, barX, barY } = BIKE;

/** The chain's line, out from the middle of the bike (m), and the size of the ring and the cog it's on. */
const CHAIN_Z = 0.046;
const RING_R = 0.098;
const COG_R = 0.036;
const LINK_M = 0.0127;
const SPOKES = 24;

/** Shapes gathered by what they're made of, then joined, so each material is drawn in one go. */
class Pile {
  private readonly by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(m: THREE.Material, ...geos: THREE.BufferGeometry[]): void {
    this.by.set(m, [...(this.by.get(m) ?? []), ...geos]);
  }
  into(group: THREE.Object3D): void {
    for (const [m, geos] of this.by) {
      const g = mergeGeometries(geos.map((x) => (x.index ? x : indexed(x))))!;
      for (const x of geos) x.dispose();
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
}

const indexed = (g: THREE.BufferGeometry) => g.setIndex([...Array(g.attributes.position!.count).keys()]);
const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);
const box = (x: number, y: number, z: number, at: THREE.Vector3, tilt = 0) => new THREE.BoxGeometry(x, y, z).rotateZ(tilt).translate(at.x, at.y, at.z);
/** A disc or rod across the bike. */
const across = (r: number, w: number, at: THREE.Vector3, seg = 24, r2 = r) => new THREE.CylinderGeometry(r2, r, w, seg).rotateX(Math.PI / 2).translate(at.x, at.y, at.z);
/** Turned on a lathe round the axle: [radius, z] pairs. */
const turned = (profile: readonly (readonly [number, number])[], seg = 96) => new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2);
const flat = (h: number, w = h) => () => [h, w] as const;

function frame(kit: Kit): Pile {
  const p = new Pile();
  // The tubes swell where they meet, as moulded carbon does.
  const seatLow = lerp(bb, seatTop, 0.04);
  p.add(
    kit.paint,
    tube([seatLow, seatTop], (t) => [along([[0, 0.03], [0.2, 0.019], [0.85, 0.018], [1, 0.021]], t), along([[0, 0.03], [0.25, 0.013], [1, 0.0125]], t)]),
    tube([lerp(seatTop, headTop, -0.02), lerp(seatTop, headTop, 1).add(V(0, -0.02))], (t) => [along([[0, 0.02], [0.15, 0.0145], [0.8, 0.019], [1, 0.027]], t), along([[0, 0.013], [0.5, 0.015], [1, 0.021]], t)]),
    tube([lerp(headLow, headTop, -0.04), lerp(headLow, headTop, 0.5), headTop], (t) => [along([[0, 0.029], [0.5, 0.023], [1, 0.024]], t), along([[0, 0.025], [0.5, 0.018], [1, 0.021]], t)]),
  );
  const down = tube([bb, downTop], (t) => [along([[0, 0.034], [0.2, 0.026], [0.8, 0.026], [1, 0.034]], t), along([[0, 0.034], [0.25, 0.021], [0.8, 0.02], [1, 0.021]], t)], { rings: 24, around: 32 });
  // The name goes along the tube.
  const uv = down.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  p.add(kit.downTube, down);
  p.add(kit.paint, across(0.026, 0.074, bb, 28));
  for (const s of [-1, 1]) {
    p.add(
      kit.paint,
      tube([V(bb.x - 0.02, bb.y + 0.005, s * 0.026), V(bb.x - 0.13, bb.y + 0.02, s * 0.031), V(rear.x + 0.09, rear.y - 0.008, s * 0.052), V(rear.x, rear.y, s * 0.062)], (t) => [along([[0, 0.022], [0.5, 0.013], [1, 0.011]], t), along([[0, 0.011], [0.4, 0.008], [1, 0.006]], t)]),
      tube([V(seatTop.x + 0.026, seatTop.y - 0.11, s * 0.008), V(seatTop.x - 0.03, seatTop.y - 0.2, s * 0.03), V(rear.x, rear.y, s * 0.062)], (t) => [along([[0, 0.013], [1, 0.008]], t), along([[0, 0.009], [1, 0.0055]], t)]),
      // Fork: shoulders out of the crown, then nearly straight blades, thinner towards the axle.
      tube([V(headLow.x, headLow.y + 0.012, s * 0.006), V(headLow.x + 0.004, headLow.y - 0.02, s * 0.03), V(headLow.x + 0.022, headLow.y - 0.13, s * 0.045), V(front.x, front.y, s * 0.053)], (t) => [along([[0, 0.024], [0.2, 0.02], [1, 0.009]], t), along([[0, 0.014], [1, 0.0065]], t)]),
    );
  }
  // Seatpost, clamp, saddle on its rails.
  const post = V(seatTop.x - 0.017, seatTop.y + 0.032);
  p.add(kit.carbon, tube([lerp(bb, seatTop, 0.96), post], flat(0.0135, 0.0105)));
  p.add(kit.black, box(0.05, 0.014, 0.046, post));
  const sy = seatTop.y + 0.05;
  const sx = seatTop.x - 0.02;
  for (const s of [-1, 1]) p.add(kit.steel, tube([V(sx - 0.1, sy + 0.004, s * 0.034), V(sx - 0.05, sy - 0.014, s * 0.022), V(sx + 0.04, sy - 0.014, s * 0.02), V(sx + 0.12, sy, s * 0.008)], flat(0.0035)));
  const saddle: Ring[] = Array.from({ length: 28 }, (_, i) => {
    const t = i / 27;
    const end = Math.min(1, Math.sin(Math.PI * Math.min(1, Math.max(0.0001, t))) * 4.2) || 0;
    return {
      p: V(sx - 0.135 + 0.27 * t, sy + 0.004 + along([[0, 0.008], [0.35, 0], [0.75, 0.002], [1, -0.005]], t)),
      under: 0.012 * end,
      over: 0.012 * end,
      side: along([[0, 0.055], [0.15, 0.073], [0.5, 0.036], [0.8, 0.019], [1, 0.015]], t) * Math.sqrt(end),
    };
  });
  // Its wings drop at the sides, with a channel down the middle.
  p.add(kit.saddle, new Loft(28, 32, (u) => (Math.abs(u - 0.5) < 0.05 ? -0.45 : 0)).set(saddle).geo);
  // Rear light on the seatpost, a computer out in front.
  p.add(kit.rearLight, new THREE.CapsuleGeometry(0.009, 0.026, 4, 12).rotateZ(0.27).translate(post.x - 0.022, post.y - 0.035, 0));
  p.add(kit.black, tube([V(barX, barY), V(barX + 0.075, barY + 0.012)], flat(0.005, 0.009)), box(0.085, 0.012, 0.05, V(barX + 0.085, barY + 0.022), 0.22));
  p.add(kit.screen, box(0.07, 0.002, 0.04, V(barX + 0.0835, barY + 0.0285), 0.22));
  // Two bottles in their cages.
  for (const [a, b, from, off] of [
    [bb, downTop, 0.3, V(-0.034, 0.05)],
    [bb, seatTop, 0.24, V(0.056, 0.012)],
  ] as const) {
    const dir = b.clone().sub(a).normalize();
    const base = lerp(a, b, from).add(off);
    const turn = Math.atan2(dir.y, dir.x) - Math.PI / 2;
    const up = (g: THREE.BufferGeometry, y = 0) => g.translate(0, y, 0).rotateZ(turn).translate(base.x, base.y, 0);
    const lathe = (pts: number[][]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r!, y!)), 24);
    p.add(kit.bottle, up(lathe([[0, 0], [0.034, 0.001], [0.0365, 0.006], [0.0365, 0.075], [0.032, 0.085], [0.032, 0.1], [0.0365, 0.11], [0.0365, 0.142], [0.03, 0.152]])));
    p.add(kit.cap, up(lathe([[0.031, 0.15], [0.031, 0.165], [0.014, 0.172], [0.012, 0.188], [0, 0.189]])));
    for (const y of [0.025, 0.09]) p.add(kit.carbon, up(new THREE.TorusGeometry(y > 0.05 ? 0.034 : 0.0385, 0.0025, 6, 28).rotateX(Math.PI / 2), y));
    p.add(kit.carbon, up(new THREE.BoxGeometry(0.004, 0.12, 0.02).translate(Math.sign(off.x) * -0.038, 0, 0), 0.07));
  }
  bars(kit, p);
  brakes(kit, p);
  return p;
}

function bars(kit: Kit, p: Pile): void {
  p.add(kit.carbon, tube([headTop.clone().add(V(-0.006, 0.02)), V(barX, barY)], (t) => [along([[0, 0.02], [1, 0.015]], t), along([[0, 0.02], [1, 0.021]], t)]));
  p.add(kit.black, new THREE.CylinderGeometry(0.021, 0.022, 0.04, 20).rotateZ((16.5 * Math.PI) / 180).translate(headTop.x - 0.005, headTop.y + 0.014, 0));
  const top = [-0.13, -0.05, 0, 0.05, 0.13].map((z) => V(barX, barY, z));
  p.add(kit.carbon, across2(top, (t) => along([[0, 0.012], [0.5, 0.0159], [1, 0.012]], t)));
  for (const s of [-1, 1]) {
    p.add(
      kit.tape,
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([V(barX, barY, s * 0.125), V(barX + 0.004, barY, s * 0.17), V(barX + 0.03, barY - 0.002, s * 0.2), V(barX + 0.075, barY - 0.02, s * 0.208), V(barX + 0.097, barY - 0.06, s * 0.211), V(barX + 0.072, barY - 0.108, s * 0.213), V(barX + 0.015, barY - 0.13, s * 0.215), V(barX - 0.055, barY - 0.132, s * 0.216)]),
        48,
        0.0155,
        12,
      ),
    );
    p.add(kit.black, across(0.0155, 0.004, V(0, 0)).rotateY(Math.PI / 2).translate(barX - 0.056, barY - 0.132, s * 0.216));
    // Brake hood with its horn, and the lever hanging from it.
    p.add(kit.black, tube([V(barX + 0.05, barY - 0.008, s * 0.207), V(barX + 0.1, barY - 0.004, s * 0.205), V(barX + 0.14, barY + 0.012, s * 0.202), V(barX + 0.158, barY + 0.05, s * 0.2)], (t) => [along([[0, 0.014], [0.6, 0.018], [1, 0.013]], t), along([[0, 0.015], [0.6, 0.0155], [1, 0.011]], t)], { round: 0.012 }));
    p.add(kit.carbon, tube([V(barX + 0.14, barY + 0.01, s * 0.204), V(barX + 0.15, barY - 0.035, s * 0.208), V(barX + 0.125, barY - 0.09, s * 0.214), V(barX + 0.128, barY - 0.112, s * 0.217)], (t) => [along([[0, 0.009], [1, 0.005]], t), along([[0, 0.006], [0.6, 0.0085], [1, 0.007]], t)]));
    // Cable, tucked under the stem.
    p.add(kit.black, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(barX, barY - 0.012, s * 0.06), V(barX + 0.02, barY - 0.05, s * 0.035), V(headTop.x + 0.03, headTop.y - 0.035, s * 0.012)]), 14, 0.0025, 6));
  }
}

/** A bar across the bike. */
const across2 = (pts: THREE.Vector3[], r: (t: number) => number) => {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 1, 14);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const k = r((pos.getZ(i) - pts[0]!.z) / (pts.at(-1)!.z - pts[0]!.z));
    pos.setXY(i, barX + (pos.getX(i) - barX) * k, barY + (pos.getY(i) - barY) * k);
  }
  return g;
};

function brakes(kit: Kit, p: Pile): void {
  p.add(kit.black, box(0.05, 0.022, 0.02, V(rear.x + 0.07, rear.y + 0.035, -0.04), -0.35), box(0.022, 0.055, 0.02, V(front.x - 0.052, front.y + 0.07, -0.042), 0.35));
  // Rear derailleur: its body, and the cage's two plates with the little wheels between.
  const [a, b] = JOCKEYS;
  p.add(kit.black, tube([V(rear.x - 0.002, rear.y - 0.022, CHAIN_Z + 0.02), V(rear.x - 0.006, rear.y - 0.05, CHAIN_Z + 0.022), V(a.x, a.y, CHAIN_Z + 0.012)], flat(0.011, 0.008)));
  for (const s of [-1, 1]) p.add(kit.carbon, tube([V(a.x, a.y + 0.008, CHAIN_Z + s * 0.007), V(b.x, b.y - 0.008, CHAIN_Z + s * 0.007)], flat(0.01, 0.0015)));
  for (const j of [a, b]) p.add(kit.black, across(JOCKEY_R, 0.004, V(j.x, j.y, CHAIN_Z), 12));
  // And the front one's cage, over the ring.
  p.add(kit.black, box(0.045, 0.026, 0.012, V(bb.x - 0.012, bb.y + RING_R + 0.002, CHAIN_Z), 0.1));
}

const JOCKEY_R = 0.017;
const JOCKEYS = [V(rear.x + 0.012, rear.y - 0.068), V(rear.x + 0.03, rear.y - 0.128)] as const;

/** The chain's way round, evenly spaced, a point every link; and which way each link lies. */
function chainLine(): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const arc = (c: THREE.Vector3Like, r: number, from: number, to: number) => {
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
      pts.push(V(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, CHAIN_Z));
    }
  };
  // Forward along the bottom, up round the front of the ring, back over the top to the cog, then down through the cage.
  arc(bb, RING_R, -100, 80);
  arc(rear, COG_R, 80, 300);
  arc(JOCKEYS[0], JOCKEY_R, 110, -30);
  arc(JOCKEYS[1], JOCKEY_R, 150, 275);
  const cum = [0];
  const n = pts.length;
  for (let i = 0; i < n; i++) cum.push(cum[i]! + pts[i]!.distanceTo(pts[(i + 1) % n]!));
  const links = Math.round(cum[n]! / LINK_M / 2) * 2;
  let k = 0;
  return Array.from({ length: links }, (_, i) => {
    const d = (i * cum[n]!) / links;
    while (cum[k + 1]! < d) k++;
    return pts[k]!.clone().lerp(pts[(k + 1) % n]!, (d - cum[k]!) / (cum[k + 1]! - cum[k]!));
  });
}

interface Wheel {
  group: THREE.Group;
  spokes: THREE.Object3D | null;
  haze: THREE.Object3D | null;
}

function wheel(kit: Kit, look: RiderLook, back: boolean): Wheel {
  const p = new Pile();
  const tr = 0.0138;
  p.add(kit.tyre, new THREE.TorusGeometry(R - tr, tr, 14, 120));
  const disc = look.wheels === 'disc' && back;
  const bed = R - 0.024;
  const depth = { shallow: 0.028, deep: 0.05, deeper: 0.075, disc: 0.075 }[look.wheels];
  if (disc) {
    for (const s of [-1, 1] as const) p.add(kit.rim, turned(s > 0 ? [[0.02, 0.03], [0.1, 0.022], [bed, 0.011]] : [[bed, -0.011], [0.1, -0.022], [0.02, -0.03]]));
  } else {
    const deep = bed - depth;
    p.add(kit.rim, turned([[bed + 0.006, -0.0105], [bed, -0.0125], [bed - depth * 0.45, -0.0125], [deep + 0.006, -0.007], [deep, 0], [deep + 0.006, 0.007], [bed - depth * 0.45, 0.0125], [bed, 0.0125], [bed + 0.006, 0.0105]]));
    p.add(kit.black, tube([V(0, deep), V(0, deep - 0.035)], flat(0.0025)).rotateZ(0.13));
  }
  // Hub, brake disc on the left, and at the back the cassette on the right.
  p.add(kit.black, turned([[0.012, -0.05], [0.022, -0.034], [0.022, -0.03], [0.013, -0.024], [0.013, 0.02], [0.024, 0.026], [0.012, 0.03]].map(([r, z]) => [r!, z!] as const), 28));
  p.add(kit.steel, across(0.007, 0.13, V(0, 0), 12));
  const rotor = new THREE.Shape().absarc(0, 0, back ? 0.07 : 0.08, 0, Math.PI * 2, false);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    rotor.holes.push(new THREE.Path().absellipse(Math.cos(a) * 0.041, Math.sin(a) * 0.041, 0.013, 0.015, 0, Math.PI * 2, true, a));
  }
  p.add(kit.steel, new THREE.ExtrudeGeometry(rotor, { depth: 0.0018, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -0.045));
  if (back) for (let i = 0; i < 11; i++) p.add(kit.steel, across(0.024 + i * 0.0034, 0.0022, V(0, 0, 0.057 - i * 0.0031), 36));
  const group = new THREE.Group();
  p.into(group);
  if (disc) return { group, spokes: null, haze: null };
  const len = bed - depth;
  const laced = new Pile();
  for (let i = 0; i < SPOKES; i++) {
    const a = (i / SPOKES) * Math.PI * 2;
    const s = i % 2 ? 1 : -1;
    const lean = (i % 4 < 2 ? 1 : -1) * 0.55;
    const from = V(Math.cos(a + lean) * 0.022, Math.sin(a + lean) * 0.022, s * 0.029);
    laced.add(kit.black, tube([from, V(Math.cos(a) * len, Math.sin(a) * len, 0)], flat(0.0014, 0.0009), { rings: 2, around: 5 }));
  }
  const spokes = new THREE.Group();
  laced.into(spokes);
  const haze = new THREE.Mesh(new THREE.RingGeometry(0.02, len, 48, 1), kit.haze);
  group.add(spokes, haze);
  return { group, spokes, haze };
}

const UP = new THREE.Matrix4();

export class Bike {
  readonly group = new THREE.Group();
  private readonly kit: Kit;
  private readonly wheels: Wheel[];
  private readonly drive = new THREE.Group();
  private readonly pedals: THREE.Group[] = [];
  private readonly chain: THREE.InstancedMesh;
  private readonly line = chainLine();
  private lastD: number | null = null;
  private blur = 0;

  constructor(kit: Kit, look: RiderLook) {
    this.kit = kit;
    frame(kit).into(this.group);
    this.wheels = [wheel(kit, look, true), wheel(kit, look, false)];
    this.wheels[0]!.group.position.copy(rear);
    this.wheels[1]!.group.position.copy(front);
    this.group.add(...this.wheels.map((w) => w.group));

    const p = new Pile();
    // The rings, with teeth, on a four-armed spider; then the cranks.
    for (const [r, z, n] of [
      [RING_R, CHAIN_Z, 50],
      [0.07, CHAIN_Z - 0.008, 34],
    ] as const) {
      const s = new THREE.Shape();
      for (let i = 0; i < n * 4; i++) {
        const a = (i / (n * 4)) * Math.PI * 2;
        const q = r + (i % 4 === 1 || i % 4 === 2 ? 0.003 : -0.004);
        s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q);
      }
      s.holes.push(new THREE.Path().absarc(0, 0, r - 0.016, 0, Math.PI * 2, true));
      p.add(r === RING_R ? kit.carbon : kit.steel, new THREE.ExtrudeGeometry(s, { depth: 0.003, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, z - 0.0015));
    }
    for (let i = 0; i < 4; i++) p.add(kit.carbon, tube([V(0, 0, CHAIN_Z + 0.008), V(0.088, 0, CHAIN_Z + 0.004)], (t) => [along([[0, 0.018], [1, 0.009]], t), 0.004]).rotateZ(0.6 + (i * Math.PI) / 2));
    p.add(kit.steel, across(0.013, 0.135, V(0, 0), 20));
    for (const s of [-1, 1]) p.add(kit.carbon, tube([V(0, 0, s * 0.066), V(-s * 0.09, 0, s * 0.071), V(-s * CRANK, 0, s * 0.077)], (t) => [along([[0, 0.019], [0.3, 0.0135], [0.9, 0.011], [1, 0.013]], t), 0.0065], { around: 14, round: 0.01 }));
    p.into(this.drive);
    this.drive.position.copy(bb);
    this.group.add(this.drive);
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      const q = new Pile();
      q.add(kit.black, tube([V(-0.036, 0, s * 0.012), V(0.042, 0.002, s * 0.012)], (t) => [along([[0, 0.007], [0.5, 0.0085], [1, 0.005]], t), along([[0, 0.019], [0.4, 0.029], [1, 0.012]], t)]), across(0.006, 0.05, V(0, 0, -s * 0.012), 12));
      q.into(g);
      this.pedals.push(g);
      this.group.add(g);
    }
    // Links lie flat, outer plates and inner turn about.
    const link = mergeGeometries([new THREE.BoxGeometry(0.0145, 0.0075, 0.0055), new THREE.BoxGeometry(0.0085, 0.0045, 0.0075)])!;
    this.chain = new THREE.InstancedMesh(link, kit.steel, this.line.length);
    this.chain.frustumCulled = false;
    this.group.add(this.chain);
  }

  pose(crank: number, legs: readonly Leg[], distanceM: number): void {
    const roll = -distanceM / R;
    // Spokes passing faster than frames can follow would seem to stand still or turn back: show them as a haze.
    const step = this.lastD == null ? 0 : Math.abs(distanceM - this.lastD) / R;
    this.lastD = distanceM;
    const want = Math.max(0, Math.min(1, (step - 0.06) / 0.08));
    this.blur += (want - this.blur) * 0.2;
    for (const w of this.wheels) {
      w.group.rotation.z = roll;
      if (w.spokes) w.spokes.visible = this.blur < 0.6;
      if (w.haze) w.haze.visible = this.blur > 0.02;
    }
    this.kit.haze.opacity = this.blur;
    // Left pedal forward at 0: the left crank is made pointing forwards.
    this.drive.rotation.z = crank;
    this.pedals.forEach((g, i) => {
      g.position.copy(legs[i]!.pedal);
      g.rotation.z = -legs[i]!.toeDown;
    });
    const n = this.line.length;
    // Pedalling turns the crank angle down, and the top run of the chain goes forwards: against the line's order.
    const gone = (crank * RING_R) / LINK_M;
    const from = Math.floor(gone);
    const f = gone - from;
    for (let i = 0; i < n; i++) {
      const a = this.line[(((i + from) % n) + n) % n]!;
      const b = this.line[(((i + from + 1) % n) + n) % n]!;
      const t = Math.atan2(b.y - a.y, b.x - a.x);
      UP.makeRotationZ(t).setPosition(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, CHAIN_Z);
      this.chain.setMatrixAt(i, UP);
    }
    this.chain.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.chain.dispose();
  }
}
