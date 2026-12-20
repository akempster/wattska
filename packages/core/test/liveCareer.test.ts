import { describe, expect, it } from 'vitest';
import { careerDelta, type CareerRide, careerRideOf, computeCareer, LiveCareer, type RideNote, type Sample } from '../src/index.ts';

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
