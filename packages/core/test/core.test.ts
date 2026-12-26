import { describe, expect, it } from 'vitest';
import {
  advance,
  buildRoute,
  CommandThrottle,
  decodeFit,
  DEFAULT_FEEL,
  DEFAULT_PHYSICS,
  DEFAULT_PROFILE,
  encodeFit,
  estimateCdA,
  gradeAt,
  isFreeRide,
  normalizedPower,
  normaliseProfile,
  parseGpx,
  powerForSpeed,
  RideEngine,
  steadySpeed,
  trainerGrade,
  type PhysicsParams,
} from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const phys: PhysicsParams = { ...DEFAULT_PHYSICS, massKg: 84, cdaM2: 0.32, crr: 0.004 };

describe('physics', () => {
  it('gives plausible flat speed at 200 W', () => {
    const v = steadySpeed(200, 0, phys) * 3.6;
    expect(v).toBeGreaterThan(30);
    expect(v).toBeLessThan(36);
  });

  it('is monotonic: more power never means less speed', () => {
    for (const g of [-0.05, 0, 0.03, 0.08]) {
      let prev = -1;
      for (let p = 0; p <= 600; p += 25) {
        const v = steadySpeed(p, g, phys);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
  });

  it("puts all the trainer's power into the road: the chain has had its share already", () => {
    const v = steadySpeed(250, 0.08, phys);
    const climbing = 84 * 9.80665 * (Math.sin(Math.atan(0.08)) + 0.004 * Math.cos(Math.atan(0.08))) * v;
    expect(climbing + 0.5 * 1.225 * 0.32 * v ** 3).toBeCloseTo(250, 3);
  });

  it('powerForSpeed inverts steadySpeed', () => {
    const v = steadySpeed(250, 0.04, phys);
    expect(powerForSpeed(v, 0.04, phys)).toBeCloseTo(250, 0);
  });

  it('integration converges to the steady state', () => {
    let v = 0;
    for (let i = 0; i < 600; i++) v = advance(v, 250, 0.02, 0.1, phys);
    expect(v).toBeCloseTo(steadySpeed(250, 0.02, phys), 1);
  });

  it('estimates CdA in a sane range', () => {
    expect(estimateCdA(175, 75)).toBeGreaterThan(0.28);
    expect(estimateCdA(190, 120)).toBeLessThan(0.45);
  });
});

describe('profile', () => {
  it('rejects nonsense and keeps defaults', () => {
    const p = normaliseProfile({ riderMassKg: -3, heightCm: 999, chainrings: [50, 'x'] as unknown as number[] });
    expect(p.riderMassKg).toBe(DEFAULT_PROFILE.riderMassKg);
    expect(p.heightCm).toBe(DEFAULT_PROFILE.heightCm);
    expect(p.chainrings).toEqual(DEFAULT_PROFILE.chainrings);
  });
});

describe('routes', () => {
  it('synthetic climb has 5% on the ramp', () => {
    const climb = allRoutes().find((r) => r.id === 'climb')!;
    expect(gradeAt(climb, 5000)).toBeCloseTo(0.05, 3);
    expect(gradeAt(climb, 1000)).toBeCloseTo(0, 3);
  });

  it('parses GPX and builds a route', () => {
    let pts = '';
    for (let i = 0; i <= 200; i++) {
      const lat = 51.5 + i * 0.0001; // ~11 m per step
      pts += `<trkpt lat="${lat}" lon="-0.1"><ele>${10 + i * 0.5}</ele></trkpt>`;
    }
    const gpx = `<?xml version="1.0"?><gpx><trk><name>Test hill</name><trkseg>${pts}</trkseg></trk></gpx>`;
    const parsed = parseGpx(gpx);
    expect(parsed.name).toBe('Test hill');
    expect(parsed.points).toHaveLength(201);
    const r = buildRoute('t', 'Test hill', parsed.points, 'gpx');
    expect(r.lengthM).toBeGreaterThan(2000);
    // ~0.5 m rise per ~11.1 m → ~4.5 %
    expect(gradeAt(r, 1000, 100)).toBeCloseTo(0.045, 2);
    expect(r.points[10]!.lat).toBeDefined();
  });
});

describe('trainer control', () => {
  it('scales and clamps grade', () => {
    expect(trainerGrade(0.1, DEFAULT_FEEL)).toBeCloseTo(0.05);
    expect(trainerGrade(-0.3, DEFAULT_FEEL)).toBeCloseTo(-0.08);
    expect(trainerGrade(-0.04, DEFAULT_FEEL)).toBeCloseTo(-0.04); // descents are not scaled down
    expect(trainerGrade(0.6, DEFAULT_FEEL)).toBeCloseTo(0.2);
  });

  it('throttles repeated commands', () => {
    const t = new CommandThrottle(750, 10000);
    const sim = (grade: number) => ({ kind: 'sim' as const, params: { grade, crr: 0.004, cw: 0.2, windMs: 0 } });
    expect(t.offer(sim(0.01), 0)).toBe(true);
    expect(t.offer(sim(0.01), 100)).toBe(false); // same
    expect(t.offer(sim(0.02), 200)).toBe(false); // too soon
    expect(t.offer(sim(0.02), 800)).toBe(true);
    expect(t.offer({ kind: 'erg', watts: 200 }, 850)).toBe(true); // mode change goes now
    expect(t.offer({ kind: 'erg', watts: 200 }, 11000)).toBe(true); // keepalive
  });
});

describe('ride engine', () => {
  function ride(seconds: number, power: number, routeId = 'climb') {
    const route = allRoutes().find((r) => r.id === routeId)!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, id: 'test' });
    let now = Date.UTC(2026, 11, 5, 9, 0, 0);
    eng.start(now);
    for (let i = 0; i < seconds * 10; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: power, cadenceRpm: 85, heartRateBpm: 140 }, now);
      eng.tick(now);
    }
    return { eng, now };
  }

  it('moves and records 1 Hz samples', () => {
    const { eng, now } = ride(120, 200);
    expect(eng.sampleCount).toBeGreaterThanOrEqual(120);
    expect(eng.distanceM).toBeGreaterThan(800);
    const rec = eng.finish(now);
    expect(rec.stats.avgPowerW).toBe(200);
    expect(rec.stats.normalizedPowerW).toBe(200);
    expect(rec.laps).toHaveLength(1);
  });

  it('auto-pauses with no power and resumes when pedalling', () => {
    const route = allRoutes()[0]!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    let now = 1_000_000;
    eng.start(now);
    for (let i = 0; i < 100; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 0 }, now);
      eng.tick(now);
    }
    expect(eng.state).toBe('paused');
    const n = eng.sampleCount;
    now += 100;
    eng.pushTelemetry({ powerW: 150 }, now);
    eng.tick(now);
    expect(eng.state).toBe('riding');
    for (let i = 0; i < 30; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 150 }, now);
      eng.tick(now);
    }
    expect(eng.sampleCount).toBeGreaterThan(n);
  });

  it('treats stale power as zero', () => {
    const route = allRoutes()[0]!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    eng.start(0);
    eng.pushTelemetry({ powerW: 300 }, 0);
    expect(eng.current(5000).powerW).toBeNull();
  });

  it('sends scaled grade in sim mode and watts in erg mode', () => {
    const { eng } = ride(1, 0);
    expect(eng.command().kind).toBe('sim');
    eng.mode = 'erg';
    eng.ergWatts = 180;
    expect(eng.command()).toEqual({ kind: 'erg', watts: 180 });
  });
});

describe('FIT', () => {
  it('round-trips a ride through the official decoder', () => {
    const route = buildRoute(
      'g',
      'geo',
      Array.from({ length: 400 }, (_, i) => ({ lat: 51.5 + i * 0.0001, lon: -0.1, ele: 10 + i * 0.2 })),
      'gpx',
    );
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, id: 'fit' });
    let now = Date.UTC(2026, 11, 5, 9, 0, 0);
    eng.start(now);
    for (let i = 0; i < 1800; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 220 + (i % 50), cadenceRpm: 90, heartRateBpm: 150 }, now);
      eng.tick(now);
      if (i === 900) eng.lap(now);
    }
    const rec = eng.finish(now);
    const bytes = encodeFit(rec);
    const s = decodeFit(bytes);
    expect(s.errors).toEqual([]);
    expect(s.ok).toBe(true);
    expect(s.sport).toBe('cycling');
    expect(s.subSport).toBe('virtualActivity');
    expect(s.records).toBe(rec.samples.length);
    expect(s.laps).toBe(2);
    expect(s.hasGps).toBe(true);
    expect(s.avgPowerW).toBe(rec.stats.avgPowerW);
    expect(s.totalDistanceM).toBeCloseTo(rec.stats.distanceM, 0);
  });

  it('omits GPS on synthetic routes', () => {
    const route = allRoutes()[0]!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    let now = Date.UTC(2026, 11, 5);
    eng.start(now);
    for (let i = 0; i < 100; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 150 }, now);
      eng.tick(now);
    }
    const s = decodeFit(encodeFit(eng.finish(now)));
    expect(s.ok).toBe(true);
    expect(s.hasGps).toBe(false);
  });

  it('computes normalized power', () => {
    expect(normalizedPower(Array(60).fill(200))).toBeCloseTo(200);
    expect(normalizedPower([1, 2])).toBeNull();
  });
});

describe('sample routes', () => {
  it('are loops that close, with sensible grades, enough for an hour of riding', () => {
    const routes = allRoutes().filter((r) => !isFreeRide(r.id)); // a free ride has no loop to close
    expect(routes.length).toBeGreaterThanOrEqual(8);
    for (const r of routes) {
      const first = r.points[0]!.ele;
      const last = r.points[r.points.length - 1]!.ele;
      const lastStep = (first - last) / r.spacingM; // grade across the loop's join
      expect(Math.abs(lastStep), `${r.id} join`).toBeLessThan(0.1);
      let maxG = 0;
      for (let d = 0; d < r.lengthM; d += 50) maxG = Math.max(maxG, Math.abs(gradeAt(r, d, 50, 0)));
      expect(maxG, `${r.id} max grade`).toBeLessThan(0.09);
    }
    // At least four routes are 30 km or more (about an hour at 30 km/h) without looping.
    expect(routes.filter((r) => r.lengthM >= 30000).length).toBeGreaterThanOrEqual(4);
  });
});

describe('heart-rate zone', () => {
  it('gives the zone to one decimal from % of max HR', async () => {
    const { hrZone } = await import('../src/index.ts');
    expect(hrZone(148, 200)).toBe(3.4); // 74 %
    expect(hrZone(154, 200)).toBe(3.7);
    expect(hrZone(140, 200)).toBe(3); // exactly 70 %
    expect(hrZone(80, 200)).toBe(1); // below zone 1
    expect(hrZone(205, 200)).toBe(5.9);
    expect(hrZone(150, undefined)).toBeNull();
    expect(hrZone(null, 190)).toBeNull();
  });
});

describe('jersey colour', () => {
  it('keeps a #rrggbb colour and drops anything else', async () => {
    const { normaliseProfile } = await import('../src/index.ts');
    expect(normaliseProfile({ jerseyColour: '#3366CC' }).jerseyColour).toBe('#3366cc');
    expect(normaliseProfile({ jerseyColour: 'red' }).jerseyColour).toBeUndefined();
    expect(normaliseProfile({ jerseyColour: '#abc' }).jerseyColour).toBeUndefined();
  });
});
