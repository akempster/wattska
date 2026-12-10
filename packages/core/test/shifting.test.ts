import { describe, expect, it } from 'vitest';
import {
  buildRoute,
  DEFAULT_GEAR,
  DEFAULT_PHYSICS,
  DEFAULT_PROFILE,
  G,
  gearRatio,
  GEAR_COUNT,
  RideEngine,
  shiftedGrade,
  steadySpeed,
  VIRTUAL_GEARS,
  type PhysicsParams,
  type RiderProfile,
} from '../src/index.ts';

const phys: PhysicsParams = { ...DEFAULT_PHYSICS, massKg: 84, cdaM2: 0.32, crr: 0.004 };
const cw = 0.5 * phys.rho * phys.cdaM2;

describe('virtual gears', () => {
  it('has 24 gears getting harder, with a sensible default', () => {
    expect(GEAR_COUNT).toBe(24);
    for (let i = 1; i < VIRTUAL_GEARS.length; i++) expect(VIRTUAL_GEARS[i]!).toBeGreaterThan(VIRTUAL_GEARS[i - 1]!);
    expect(gearRatio(DEFAULT_GEAR)).toBeGreaterThan(2);
    expect(gearRatio(DEFAULT_GEAR)).toBeLessThan(2.6);
    expect(gearRatio(0)).toBe(VIRTUAL_GEARS[0]);
    expect(gearRatio(99)).toBe(VIRTUAL_GEARS[23]);
  });

  it('has a top gear tall enough not to spin out on descents', () => {
    // At least 65 km/h at 85 rpm on a 700×25 wheel.
    const kmh = (rpm: number, ratio: number) => (rpm / 60) * ratio * 2.105 * 3.6;
    expect(kmh(85, gearRatio(24))).toBeGreaterThan(65);
    // The easiest gear still gets up steep climbs slowly.
    expect(kmh(70, gearRatio(1))).toBeLessThan(7);
  });

  it('sends the road grade when the virtual gear equals the physical one', () => {
    for (const g of [-0.04, 0, 0.03, 0.08]) {
      const sent = shiftedGrade({ grade: g, speedMs: 8, virtualRatio: 3.5, physicalRatio: 3.5, phys });
      expect(sent).toBeCloseTo(g, 2);
    }
  });

  it('makes a harder gear feel harder at the same speed', () => {
    const at = (ratio: number) => shiftedGrade({ grade: 0.02, speedMs: 8, virtualRatio: ratio, physicalRatio: 50 / 14, phys });
    expect(at(gearRatio(20))).toBeGreaterThan(at(gearRatio(14)));
    expect(at(gearRatio(14))).toBeGreaterThan(at(gearRatio(5)));
  });

  it('gives the same pedal torque as the real road in that gear', () => {
    const rp = 50 / 14;
    const rv = gearRatio(18);
    const v = 9;
    const g = 0.03;
    const sent = shiftedGrade({ grade: g, speedMs: v, virtualRatio: rv, physicalRatio: rp, phys });
    const vt = (v * rp) / rv;
    const trainerForce = phys.massKg * G * (sent + phys.crr) + cw * vt * vt;
    const roadForce = phys.massKg * G * (Math.sin(Math.atan(g)) + phys.crr * Math.cos(Math.atan(g))) + cw * v * v;
    // crank torque ∝ force × ratio
    expect(trainerForce * rp).toBeCloseTo(roadForce * rv, 0);
  });

  it('asks the trainer to keep spinning when coasting downhill at terminal speed', () => {
    const v = steadySpeed(0, -0.06, phys);
    const sent = shiftedGrade({ grade: -0.06, speedMs: v, virtualRatio: gearRatio(20), physicalRatio: 50 / 14, phys });
    expect(sent).toBeLessThan(0);
  });
});

describe('ride engine shifting', () => {
  const route = buildRoute(
    'flat',
    'Flat',
    Array.from({ length: 200 }, (_, i) => ({ lat: 51.5 + i * 0.0001, lon: -0.1, ele: 10 })),
    'gpx',
  );
  const virtual: RiderProfile = { ...DEFAULT_PROFILE, shifting: 'virtual', cogTeeth: 14 };

  it('only reports a gear with virtual shifting', () => {
    expect(new RideEngine({ route, profile: DEFAULT_PROFILE }).snapshot(0).gear).toBeNull();
    expect(new RideEngine({ route, profile: virtual }).snapshot(0).gear).toMatchObject({ n: DEFAULT_GEAR, of: 24 });
  });

  it('shifts within 1–24 and a harder gear sends a higher grade', () => {
    const eng = new RideEngine({ route, profile: virtual, gear: 23 });
    expect(eng.shift(1)).toBe(true);
    expect(eng.shift(1)).toBe(false);
    expect(eng.gear).toBe(24);
    let now = 1_000_000;
    eng.start(now);
    for (let i = 0; i < 300; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 200, cadenceRpm: 90 }, now);
      eng.tick(now);
    }
    const hard = eng.command();
    eng.shift(-12);
    const easy = eng.command();
    if (hard.kind !== 'sim' || easy.kind !== 'sim') throw new Error('expected sim');
    expect(hard.params.grade).toBeGreaterThan(easy.params.grade);
  });
});
