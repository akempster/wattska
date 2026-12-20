import { describe, expect, it } from 'vitest';
import { builtInWorld, careerRideOf, type CareerRide, earnings, LiveBests, type Sample } from '../src/index.ts';

const START = Date.UTC(2026, 11, 20, 9);
const DAY = 86400_000;
const was = (daysAgo: number, w5: number, hr = 170): CareerRide => ({ id: `d${daysAgo}-${w5}`, date: new Date(START - daysAgo * DAY).toISOString(), distanceM: 0, movingS: 3600, ascentM: 0, workKj: 0, curve: { '5': w5 }, facts: { v: 3, maxSpeedMs: 0, efforts: {}, maxHrBpm: hr } });
const earning = (r: CareerRide) => ({ ...r, startedAt: Date.parse(r.date!) });
const paid = (rides: CareerRide[], since = 0) => earnings(builtInWorld(), rides.map(earning), since).map((e) => e.bests.map((b) => `${b.id}:${b.amount}`).join(' '));

describe('personal bests in the saved rides', () => {
  it('pay for beating a mark, not for setting the first', () => {
    expect(paid([was(3, 500), was(2, 500), was(1, 501, 171)])).toEqual(['', '', 'power-5:10 max-hr:5']);
    expect(earnings(builtInWorld(), [was(3, 500), was(1, 600)].map(earning), 0)[1]!.total).toBe(10);
  });

  it('pay once a day for each kind, by the rider\'s own date', () => {
    const late = (h: number, w: number, tzMin?: number): CareerRide => ({ ...was(0, w), id: `${h}`, date: new Date(Date.UTC(2026, 5, 1, h)).toISOString(), ...(tzMin ? { tzMin } : {}) });
    const first = { ...was(0, 500), date: new Date(Date.UTC(2026, 4, 1)).toISOString() };
    expect(paid([first, late(10, 510), late(11, 520), { ...late(12, 400), facts: { v: 3, maxSpeedMs: 0, efforts: {}, maxHrBpm: 180 } }])).toEqual(['', 'power-5:10', '', 'max-hr:5']);
    // 22:00 and 23:30 UTC are different days an hour ahead.
    expect(paid([first, late(22, 510, 60), late(23, 520, 60)])).toEqual(['', 'power-5:10', 'power-5:10']);
  });

  it('count rides from before exploring began as marks to beat, unpaid', () => {
    expect(paid([was(5, 500), was(4, 600), was(1, 550), was(0, 610)], START - 2 * DAY)).toEqual(['', 'power-5:10']);
  });
});

describe('personal bests during the ride', () => {
  /** 200 W, with sprints: [from second, watts], 8 s each. */
  const samples = (n: number, sprints: [number, number][]): Sample[] =>
    Array.from({ length: n }, (_, i) => ({ t: START + i * 1000, powerW: sprints.find(([at]) => i >= at && i < at + 8)?.[1] ?? 200, cadenceRpm: 90, heartRateBpm: 140, speedMs: 10, distanceM: i * 10, altitudeM: 0, grade: 0 }));
  const along = (rides: CareerRide[], all: Sample[]) => {
    const live = new LiveBests(rides, 120);
    const out: { at: number; id: string; value: number; amount: number }[] = [];
    for (let n = 1; n <= all.length; n++) {
      const s = all.slice(0, n);
      for (const b of live.update(careerRideOf('now', START, s, null), s)) out.push({ at: n, id: b.id, value: b.value, amount: b.amount });
    }
    return out;
  };

  it('says so once the sprint is over, once for each sprint, and pays the first', () => {
    const got = along([was(3, 500)], samples(400, [[150, 700], [200, 710], [300, 800]]));
    expect(got).toEqual([
      { at: expect.any(Number), id: 'power-5', value: 700, amount: 10 },
      // 710 W is hardly better than 700; 800 W is.
      { at: expect.any(Number), id: 'power-5', value: 800, amount: 0 },
    ]);
    expect(got[0]!.at).toBeGreaterThanOrEqual(158);
    expect(got[0]!.at).toBeLessThan(175);
  });

  it('pays nothing for a kind already paid today, and never more than the saved ride will', () => {
    const before = [was(3, 500), { ...was(0, 600), date: new Date(START - 3600_000).toISOString() }];
    const all = samples(400, [[150, 700]]);
    expect(along(before, all)).toMatchObject([{ id: 'power-5', amount: 0 }]);
    expect(paid([...before, careerRideOf('now', START, all, null)])).toEqual(['', 'power-5:10', '']);
  });

  it('ignores a heart rate spike', () => {
    const all = samples(400, []).map((s, i) => ({ ...s, heartRateBpm: i >= 200 && i < 203 ? 215 : 140 }));
    expect(along([was(3, 900, 170)], all)).toEqual([]);
  });
});
