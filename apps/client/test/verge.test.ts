import { describe, expect, it } from 'vitest';
import { homeWorld } from '@wattska/core';
import { grainData } from '../src/views/chase/grain.ts';
import { ROAD_W, worldLines } from '../src/views/chase/roads.ts';
import { VergePlan, vergeLevel } from '../src/views/chase/verge.ts';

const lines = worldLines(homeWorld());
const plan = (o: Partial<ConstructorParameters<typeof VergePlan>[0]> = {}) =>
  new VergePlan({ lines, seed: 5, height: () => -1000, paved: () => false, skip: () => false, moorFrom: 360, ...o });
const lv = vergeLevel(3)!;

describe('verges', () => {
  it('keeps grass and flowers off every road, junctions and hairpins included', () => {
    const p = plan();
    // Every piece of road, sampled each half metre, in 10 m squares.
    const grid = new Map<string, [number, number][]>();
    for (const l of lines)
      for (let i = 1; i < l.x.length; i++)
        for (let f = 0; f < 1; f += 0.05) {
          const x = l.x[i - 1]! + (l.x[i]! - l.x[i - 1]!) * f;
          const z = l.z[i - 1]! + (l.z[i]! - l.z[i - 1]!) * f;
          const k = `${Math.floor(x / 10)},${Math.floor(z / 10)}`;
          grid.set(k, [...(grid.get(k) ?? []), [x, z]]);
        }
    let closest = Infinity;
    let n = 0;
    for (let i = 0; i < p.stretches.length; i += 7)
      for (const t of p.plant(p.stretches[i]!, vergeLevel(2)!)) {
        if (t.kind === 'grit') continue;
        n++;
        const cx = Math.floor(t.x / 10);
        const cz = Math.floor(t.z / 10);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [x, z] of grid.get(`${cx + a},${cz + b}`) ?? []) closest = Math.min(closest, Math.hypot(t.x - x, t.z - z));
      }
    expect(n).toBeGreaterThan(5000);
    expect(closest).toBeGreaterThan(ROAD_W / 2 + 0.05);
  });

  it('grows the same each time, and nothing where it is told not to', () => {
    const p = plan();
    expect(p.plant(p.stretches[40]!, lv)).toEqual(p.plant(p.stretches[40]!, lv));
    const none = plan({ skip: () => true });
    expect(none.plant(none.stretches[40]!, lv)).toEqual([]);
  });

  it('is only for the levels that can afford it', () => {
    expect([0, 1].map((d) => vergeLevel(d as 0 | 1))).toEqual([null, null]);
    expect(vergeLevel(2)!.range).toBeLessThan(lv.range);
  });
});

describe('ground grain', () => {
  it('neither lightens nor darkens the ground overall', () => {
    const px = grainData();
    const mean = (c: number) => px.reduce((a, v, i) => (i % 4 === c ? a + v : a), 0) / (px.length / 4) / 255;
    expect(mean(0)).toBeCloseTo(0.5, 1);
    expect(mean(1)).toBeCloseTo(0.5, 1);
  });
});
