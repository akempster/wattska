import { describe, expect, it } from 'vitest';
import { climbAhead, findClimbs } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const route = (id: string) => allRoutes().find((r) => r.id === id)!;

describe('climbs', () => {
  it('finds the 6 km climb at about 5 %', () => {
    const r = route('climb');
    const cs = findClimbs(r);
    const big = cs.reduce((a, c) => (c.ascentM > a.ascentM ? c : a));
    expect(big.lengthM).toBeGreaterThan(5000);
    expect(big.lengthM).toBeLessThan(7000);
    expect(big.avgGrade).toBeGreaterThan(0.04);
    expect(big.avgGrade).toBeLessThan(0.06);
  });

  it('finds both climbs on Two climbs, and none on the flat loop', () => {
    const cs = findClimbs(route('two-climbs')).filter((c) => c.ascentM > 50);
    expect(cs.length).toBe(2);
    expect(cs[1]!.avgGrade).toBeGreaterThan(cs[0]!.avgGrade);
    expect(findClimbs(route('flat'))).toEqual([]);
  });

  it('reports the next climb, then progress on it, across laps', () => {
    const r = route('repeats');
    const cs = findClimbs(r);
    const c = cs[0]!;
    const before = climbAhead(r, cs, c.startM - 300)!;
    expect(before.onClimb).toBe(false);
    expect(before.toStartM).toBeCloseTo(300);
    const on = climbAhead(r, cs, c.startM + 100)!;
    expect(on.onClimb).toBe(true);
    expect(on.toTopM).toBeCloseTo(c.lengthM - 100);
    // Second lap: the same climb, one lap further on.
    const lap2 = climbAhead(r, cs, r.lengthM + c.startM - 300)!;
    expect(lap2.absStartM).toBeCloseTo(r.lengthM + c.startM);
    expect(climbAhead(r, cs, c.startM - 5000, 2000)).toBeNull();
  });
});
