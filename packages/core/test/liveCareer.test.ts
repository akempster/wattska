import { describe, expect, it } from 'vitest';
import { careerDelta, type CareerRide, careerRideOf, computeCareer, decodeFitDetail, DEFAULT_PROFILE, encodeFit, LiveCareer, powerCurve, RideEngine, rideFacts, type RideNote, type Sample } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const START = Date.UTC(2026, 11, 20, 9);
/** Steady samples, one a second. */
const samples = (n: number, speedMs = 10, powerW = 200): Sample[] =>
  Array.from({ length: n }, (_, i) => ({ t: START + i * 1000, powerW, cadenceRpm: 90, heartRateBpm: 140, speedMs, distanceM: i * speedMs, altitudeM: 100 + i * 0.1, grade: 0.01 }));
const past = (id: string, km: number): CareerRide => ({ id, date: new Date(START - 86400_000).toISOString(), distanceM: km * 1000, movingS: km * 120, ascentM: 0, workKj: 0 });
const key = (n: RideNote) => (n.kind === 'level' ? `level-${n.level}` : n.id);

/** Ride it a few seconds at a time, as the app does. */
function rideAlong(rides: CareerRide[], all: Sample[], ftpW: number | null = 250): { at: number; note: RideNote }[] {
  const live = new LiveCareer({ rides, ftpW, minCountedS: 120 });
  const out: { at: number; note: RideNote }[] = [];
  for (let n = 5; n <= all.length; n += 5) for (const note of live.update(careerRideOf('now', START, all.slice(0, n), ftpW))) out.push({ at: n, note });
  return out;
}

describe('achievements during the ride', () => {
  it('go by the same power bests as the saved ride, pauses and all', () => {
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
    let now = START + 730; // rides don't start on a whole second
    eng.start(now);
    for (let i = 0; i < 9000; i++) {
      now += 100;
      if (i === 2003) eng.pause(now);
      if (i === 4518) eng.resume(now);
      eng.pushTelemetry({ powerW: i < 4000 ? 300 : 220, cadenceRpm: 90, heartRateBpm: 140 }, now);
      eng.tick(now);
    }
    const ride = eng.finish(now);
    const saved = decodeFitDetail(encodeFit(ride));
    const live = careerRideOf('now', ride.startedAt, ride.samples, null).curve!;
    expect(live).toEqual(powerCurve(saved.power.map((w) => w ?? 0), [5, 60, 300, 1200], saved.t));
    expect(live['300']).toBeLessThan(230); // 200 s at 300 W, then a rest
  });

  it('go by the same fastest 5 km and hard minutes as the saved ride, with a pause on the way', () => {
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
    let now = START + 730;
    eng.start(now);
    for (let i = 0; i < 7200; i++) {
      now += 100;
      if (i === 3303) eng.pause(now); // under 5 km either side
      if (i === 4203) eng.resume(now); // 90 s
      eng.pushTelemetry({ powerW: i < 3300 ? 280 : 240, cadenceRpm: 90, heartRateBpm: 140 }, now);
      eng.tick(now);
    }
    const ride = eng.finish(now);
    const saved = rideFacts(decodeFitDetail(encodeFit(ride)), 250);
    const live = careerRideOf('now', ride.startedAt, ride.samples, 250).facts!;
    expect(live.efforts['5000']).toBe(saved.efforts['5000']);
    expect(live.hard).toEqual(saved.hard);
    // With the pause left out it would be faster.
    const moving = rideFacts({ t: ride.samples.map((_, i) => i), speedMs: [], distanceM: ride.samples.map((s) => s.distanceM) });
    expect(live.efforts['5000']! - moving.efforts['5000']!).toBeGreaterThan(30);
  });

  it('come as they are earned, once each, and not before the ride counts', () => {
    const got = rideAlong([past('a', 95)], samples(1200, 10, 900));
    const keys = got.map((g) => key(g.note));
    expect(new Set(keys).size).toBe(keys.length);
    expect(got.find((g) => key(g.note) === 'sprint-800')!.at).toBe(120); // done in 5 s, but the ride counts from 2 min
    expect(got.find((g) => key(g.note) === 'dist-100')!.at).toBe(505); // 95 km before, 5 km now
  });

  it('agree with what the server gives when the ride is saved, less those for finishing it', () => {
    const before = [past('a', 95)];
    const all = samples(4000, 11, 260);
    const got = rideAlong(before, all);
    const d = careerDelta(computeCareer(before), computeCareer([...before, careerRideOf('now', START, all, 250)]), 'now');
    expect(got.flatMap((g) => (g.note.kind === 'achievement' ? [g.note.id] : [])).sort()).toEqual(d.newAchievements.map((a) => a.id).sort());
    expect(Math.max(...got.map((g) => (g.note.kind === 'level' ? g.note.level : 0)))).toBe(d.level.n);
  });

  it("leaves finishing a ride, and its XP, for the finish screen", () => {
    const keys = rideAlong([], samples(600)).map((g) => key(g.note));
    expect(keys).not.toContain('rides-1');
    expect(keys).not.toContain('level-2');
  });

  it('say which time it is when one is earned again', () => {
    const got = rideAlong([past('a', 101)], samples(10_100, 10));
    expect(got.map((g) => g.note).find((n) => key(n) === 'ride-100')).toMatchObject({ times: 2, xp: 80 });
    expect(got.map((g) => key(g.note))).not.toContain('year-first'); // already had this year
  });
});
