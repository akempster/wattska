import { describe, expect, it } from 'vitest';
import { type Box, liftClear, valueScale } from '../src/views/fit.ts';

describe('chart scales', () => {
  it('never go below 0 when nothing does', () => {
    expect(valueScale([0, 40]).lo).toBe(0); // was −3 km/h
    expect(valueScale([1, 60, null]).lo).toBe(0);
    expect(valueScale([-1e-14, 40]).lo).toBe(0); // rounding left by the smoothing
    expect(valueScale([0, 0, 0])).toEqual({ lo: 0, hi: 1.08 });
  });
  it('keep room under a line well above 0, and follow values that are below it', () => {
    expect(valueScale([120, 170])).toEqual({ lo: 116, hi: 174 });
    expect(valueScale([-3, 47]).lo).toBe(-7); // a road below the sea
  });
  it('start at 0 when asked, and stand up to no values', () => {
    expect(valueScale([100, 200], true)).toEqual({ lo: 0, hi: 216 });
    expect(valueScale([null, null])).toEqual({ lo: 0, hi: 1 });
  });
});

describe('labels clear of signs', () => {
  const label: Box = { x0: 100, y0: 43, x1: 160, y1: 56 };
  const over = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const moved = (lift: number): Box => ({ ...label, y0: label.y0 - lift, y1: label.y1 - lift });
  it('stay put with nothing in the way', () => {
    expect(liftClear(label, [])).toBe(0);
    expect(liftClear(label, [{ x0: 170, y0: 40, x1: 200, y1: 90 }])).toBe(0);
    expect(liftClear(label, [{ x0: 120, y0: 60, x1: 150, y1: 100 }])).toBe(0);
  });
  it('move above a board, and above the next one if that is in the way too', () => {
    const boards = [
      { x0: 130, y0: 25, x1: 165, y1: 45 },
      { x0: 120, y0: 48, x1: 155, y1: 94 },
    ];
    for (const signs of [boards.slice(1), boards, [...boards].reverse()]) {
      const lift = liftClear(label, signs);
      expect(lift).toBeGreaterThan(0);
      for (const s of signs) expect(over(moved(lift), s)).toBe(false);
    }
  });
});
