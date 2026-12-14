import { describe, expect, it } from 'vitest';
import { powerCurve, powerForBests } from '../src/index.ts';

/** n seconds of the same power and cadence. */
const run = (n: number, w: number, rpm: number) => ({ p: Array<number>(n).fill(w), c: Array<number>(n).fill(rpm) });
const join = (...parts: { p: number[]; c: number[] }[]) => ({ p: parts.flatMap((x) => x.p), c: parts.flatMap((x) => x.c) });

describe('power for bests', () => {
  it('leaves out the legs catching the flywheel after coasting a descent', () => {
    // Seen on a Neo 2T: coasting, a 7 s burst up to 786 W at 150-160 rpm, coasting again.
    const ride = join(run(60, 180, 90), run(10, 0, 0), { p: [199, 401, 786, 748, 687, 438, 47], c: [138, 148, 157, 162, 158, 158, 158] }, run(10, 0, 0), run(60, 180, 90));
    const clean = powerForBests(ride.p, ride.c);
    expect(Math.max(...clean)).toBe(180);
    expect(powerCurve(clean, [1, 5])).toEqual({ 1: 180, 5: 180 });
    expect(clean).toHaveLength(ride.p.length);
  });

  it('keeps a real sprint: out of steady riding, or slower than a catch', () => {
    const fromRiding = join(run(60, 180, 90), run(8, 700, 120), run(60, 180, 90));
    expect(Math.max(...powerForBests(fromRiding.p, fromRiding.c))).toBe(700);
    // A standing start after a stop: big watts but normal cadence.
    const standing = join(run(10, 0, 0), run(8, 650, 100), run(10, 0, 0));
    expect(Math.max(...powerForBests(standing.p, standing.c))).toBe(650);
    // High cadence for longer than a catch takes.
    const spinUp = join(run(10, 0, 0), run(20, 400, 150), run(10, 0, 0));
    expect(Math.max(...powerForBests(spinUp.p, spinUp.c))).toBe(400);
  });

  it('copes with gaps in the data', () => {
    expect(powerForBests([null, 100, null], [null, 90, null])).toEqual([0, 100, 0]);
  });
});
