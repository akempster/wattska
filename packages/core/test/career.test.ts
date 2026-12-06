import { describe, expect, it } from 'vitest';
import {
  baseXp,
  careerDelta,
  effortXp,
  hardSeconds,
  computeCareer,
  fastestEfforts,
  levelFor,
  rideFacts,
  rideXp,
  xpForLevel,
  type CareerRide,
} from '../src/index.ts';

const DAY = 86400_000;
const NOW = Date.UTC(2026, 11, 6, 12);
const ride = (id: string, daysAgo: number, km: number, extra: Partial<CareerRide> = {}): CareerRide => ({
  id,
  date: new Date(NOW - daysAgo * DAY).toISOString(),
  distanceM: km * 1000,
  movingS: km * 120, // 30 km/h
  ascentM: km * 10,
  workKj: km * 25,
  ...extra,
});

describe('fastest efforts', () => {
  it('finds the fastest window and scales the overshoot', () => {
    // 1 Hz, 10 m/s for 600 s then 20 m/s for 600 s.
    const t: number[] = [];
    const d: number[] = [];
    let x = 0;
    for (let i = 0; i <= 1200; i++) {
      t.push(i);
      d.push(x);
      x += i < 600 ? 10 : 20;
    }
    const e = fastestEfforts(t, d, [5000, 10000, 20000]);
    expect(e['5000']).toBe(250); // all in the fast part
    expect(e['10000']).toBe(500);
    expect(e['20000']).toBeUndefined(); // ride covered 18 km
  });

  it('works out facts from a ride detail', () => {
    const f = rideFacts({ t: [0, 1, 2], speedMs: [5, 12.3, null], distanceM: [0, 5, 17] });
    expect(f.maxSpeedMs).toBe(12.3);
    expect(f.efforts).toEqual({});
  });
});

describe('levels', () => {
  it('starts at level 1 and gets steeper', () => {
    expect(levelFor(0).n).toBe(1);
    expect(levelFor(xpForLevel(2)).n).toBe(2);
    expect(levelFor(xpForLevel(2) - 1).n).toBe(1);
    expect(xpForLevel(11) - xpForLevel(10)).toBeGreaterThan(xpForLevel(3) - xpForLevel(2));
  });

  it('has no top level', () => {
    for (const n of [2, 50, 100, 101, 500, 2000]) {
      expect(levelFor(xpForLevel(n)).n).toBe(n);
      expect(levelFor(xpForLevel(n) - 1).n).toBe(n - 1);
    }
    const big = levelFor(1e12);
    expect(big.n).toBeGreaterThan(100);
    expect(big.next).toBeGreaterThan(big.xp);
  });

  it('gives a typical hour about 300 base XP', () => {
    expect(rideXp({ id: 'x', distanceM: 30000, movingS: 3600, ascentM: 300, workKj: 700 })).toBe(300);
  });

  it('adds an effort bonus for hard minutes on top of the base', () => {
    // 10 min easy, 20 min at threshold, 5 min above, against FTP 250 (30 s smoothing blurs the edges).
    const p = [...Array(600).fill(150), ...Array(1200).fill(250), ...Array(300).fill(300)];
    const h = hardSeconds(p, 250);
    expect(h.threshold).toBeGreaterThan(1150);
    expect(h.vo2).toBeGreaterThan(270);
    const easy: CareerRide = { id: 'e', distanceM: 20000, movingS: 2100, ascentM: 0, workKj: 300 };
    const hard: CareerRide = { ...easy, id: 'h', facts: { v: 2, maxSpeedMs: 10, efforts: {}, hard: h, ftpW: 250 } };
    expect(baseXp(hard)).toBe(baseXp(easy));
    expect(effortXp(easy)).toBe(0);
    expect(effortXp(hard)).toBeGreaterThan(80); // ~20 × 3 + 5 × 5 + a little tempo
    expect(rideXp(hard)).toBe(baseXp(hard) + effortXp(hard));
  });
});

describe('career', () => {
  it('totals, year totals and records with their rides', () => {
    const c = computeCareer(
      [
        ride('old', 400, 100, { facts: { v: 1, maxSpeedMs: 20, efforts: { '40000': 3500 } } }),
        ride('new', 3, 45, { facts: { v: 1, maxSpeedMs: 15, efforts: { '40000': 4000 } } }),
      ],
      NOW,
    );
    expect(c.totals.rides).toBe(2);
    expect(c.totals.distanceM).toBe(145000);
    expect(c.year.rides).toBe(1);
    const all = Object.fromEntries(c.records.allTime.map((r) => [r.id, r]));
    const year = Object.fromEntries(c.records.year.map((r) => [r.id, r]));
    expect(all['effort-40000']).toMatchObject({ value: 3500, rideId: 'old' });
    expect(year['effort-40000']).toMatchObject({ value: 4000, rideId: 'new' });
    expect(all['max-speed']!.rideId).toBe('old');
  });

  it('unlocks achievements on the ride that earned them and shows progress', () => {
    const c = computeCareer([ride('a', 20, 60), ride('b', 10, 50)], NOW);
    const a = Object.fromEntries(c.achievements.map((x) => [x.id, x]));
    expect(a['rides-1']!.unlocked?.rideId).toBe('a');
    expect(a['dist-100']!.unlocked?.rideId).toBe('b'); // 60 + 50 crosses 100 km on ride b
    expect(a['ride-40']!.unlocked?.rideId).toBe('a');
    expect(a['rides-10']!.unlocked).toBeNull();
    expect(a['rides-10']!.progress).toEqual({ value: 2, target: 10 });
    expect(c.xpFromAchievements).toBeGreaterThan(0);
  });

  it('counts weekly streaks and drops a stale one', () => {
    const weekly = [0, 7, 14, 21].map((w) => ride(`w${w}`, w + 1, 20));
    expect(computeCareer(weekly, NOW).weekStreak).toBe(4);
    expect(computeCareer(weekly, NOW).achievements.find((a) => a.id === 'streak-4')!.unlocked).not.toBeNull();
    expect(computeCareer(weekly, NOW + 30 * DAY).weekStreak).toBe(0);
  });

  it('reports what a new ride changed', () => {
    const prev = [ride('a', 10, 30, { facts: { v: 1, maxSpeedMs: 14, efforts: {} } })];
    const next = ride('b', 1, 42, { facts: { v: 1, maxSpeedMs: 16, efforts: { '40000': 4400 } } });
    const d = careerDelta(computeCareer(prev, NOW), computeCareer([...prev, next], NOW), 'b');
    expect(d.xpGained).toBeGreaterThan(rideXp(next));
    expect(d.xp.base + d.xp.effort + d.xp.achievements).toBe(d.xpGained);
    expect(d.newAchievements.map((a) => a.id)).toContain('ride-40');
    expect(d.newAchievements.map((a) => a.id)).toContain('tt40-75');
    const speed = d.newRecords.find((r) => r.id === 'max-speed');
    expect(speed).toMatchObject({ value: 16, previous: 14 });
    expect(d.newRecords.find((r) => r.id === 'effort-40000')).toMatchObject({ previous: null });
  });
});
