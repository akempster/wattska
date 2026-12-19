import { describe, expect, it } from 'vitest';
import { GearEstimator } from '../src/index.ts';

const CASSETTE = [11, 12, 13, 14, 15, 17, 19, 21, 24, 27, 30];
const WHEEL = 2.1;

/** Ride `s` seconds in a gear, with readings a few percent out either way. */
function ride(e: GearEstimator, ring: number, cog: number, t0: number, s: number, powerW = 150): number {
  for (let i = 0; i < s; i++) {
    const cadenceRpm = 85;
    const off = 1 + 0.025 * Math.sin((t0 / 1000 + i) * 1.7);
    e.push({ cadenceRpm, powerW, speedKmh: (cadenceRpm / 60) * (ring / cog) * WHEEL * 3.6 * off }, WHEEL, t0 + i * 1000);
  }
  return t0 + s * 1000;
}

describe('real gear', () => {
  it('names a gear that stands alone, and follows a shift in a few seconds', () => {
    const e = new GearEstimator([50, 34], CASSETTE);
    let t = ride(e, 50, 14, 0, 15);
    expect(e.current(t)).toMatchObject({ ring: 50, cog: 14 });
    t = ride(e, 50, 15, t, 10);
    expect(e.current(t)).toMatchObject({ ring: 50, cog: 15 });
    t = ride(e, 34, 15, t, 15);
    expect(e.current(t)).toMatchObject({ ring: 34, cog: 15 });
  });

  it('gives only the ratio for gears too alike to tell apart, until a shift settles it', () => {
    const e = new GearEstimator([50, 34], CASSETTE);
    let t = ride(e, 50, 19, 0, 60); // 34x13 is 0.6 % away
    const g = e.current(t)!;
    expect(g).toMatchObject({ ring: null, cog: null });
    expect(g.ratio).toBeCloseTo(50 / 19, 1);
    const known = new GearEstimator([50, 34], CASSETTE);
    t = ride(known, 50, 14, 0, 20);
    for (const cog of [15, 17, 19]) t = ride(known, 50, cog, t, 12);
    expect(known.current(t)).toMatchObject({ ring: 50, cog: 19 });
  });

  it('ignores coasting, and gives up after a while of it', () => {
    const e = new GearEstimator([50, 34], CASSETTE);
    const t = ride(e, 50, 14, 0, 15);
    ride(e, 34, 30, t, 5, 0);
    expect(e.current(t + 5000)).toMatchObject({ ring: 50, cog: 14 });
    expect(e.current(t + 20_000)).toBeNull();
  });

  it('has nothing to say before the first reading', () => {
    expect(new GearEstimator([50], CASSETTE).current(0)).toBeNull();
  });
});
