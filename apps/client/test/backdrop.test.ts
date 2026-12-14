import { describe, expect, it } from 'vitest';
import { turbineSites } from '../src/views/chase/turbines.ts';
import { SUMMIT_MIN_CLIMB, summitSpot } from '../src/views/chase/flag.ts';

// A road along z = 0, and a hill rising to the north-east.
const roadDist = (_x: number, z: number, maxR = 40) => (Math.abs(z) <= maxR ? Math.abs(z) : Infinity);
const height = (x: number, z: number) => 200 * Math.exp(-((x - 2500) ** 2 + (z - 2500) ** 2) / 1500 ** 2);
const bounds = { minX: -4000, maxX: 4000, minZ: -4000, maxZ: 4000 };

describe('wind turbines', () => {
  const sites = turbineSites({ seed: 7, bounds, height, roadDist, skip: () => false });

  it('stand in rows on the high ground, well clear of the road', () => {
    expect(sites.length).toBeGreaterThanOrEqual(3);
    expect(sites.length).toBeLessThanOrEqual(12);
    for (const s of sites) expect(Math.abs(s.z)).toBeGreaterThanOrEqual(320);
    // The first farm is on the hill.
    expect(height(sites[0]!.x, sites[0]!.z)).toBeGreaterThan(150);
  });

  it('keep their spacing and stay off ground that is skipped', () => {
    for (let i = 0; i < sites.length; i++)
      for (let j = i + 1; j < sites.length; j++) expect(Math.hypot(sites[i]!.x - sites[j]!.x, sites[i]!.z - sites[j]!.z)).toBeGreaterThan(150);
    const none = turbineSites({ seed: 7, bounds, height, roadDist, skip: (x) => x > 0 });
    for (const s of none) expect(s.x).toBeLessThanOrEqual(0);
  });

  it('are the same every time for a world', () => {
    expect(turbineSites({ seed: 7, bounds, height, roadDist, skip: () => false })).toEqual(sites);
  });
});

describe('summit flag', () => {
  const line = (ele: (i: number) => number) => {
    const n = 200;
    return { x: Array.from({ length: n }, (_, i) => i * 10), z: Array.from({ length: n }, () => 0), ele: Array.from({ length: n }, (_, i) => ele(i)) };
  };
  const dist = (_x: number, z: number) => Math.abs(z);

  it('stands beside the road at the top of the climb', () => {
    const spot = summitSpot([line((i) => 100 + 150 * Math.sin((i / 199) * Math.PI))], 6, dist);
    expect(spot).not.toBeNull();
    expect(Math.abs(spot!.x - 1000)).toBeLessThan(15);
    expect(Math.abs(spot!.z)).toBeCloseTo(6, 0);
  });

  it('has none where the road hardly climbs', () => {
    expect(summitSpot([line((i) => 10 + (i / 199) * (SUMMIT_MIN_CLIMB - 5))], 6, dist)).toBeNull();
  });
});
