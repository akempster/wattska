import { describe, expect, it } from 'vitest';
import { powerCurve, withoutSpikes } from '../src/index.ts';

describe('false power readings', () => {
  const steady = Array.from({ length: 60 }, () => 200);
  const having = (at: number, ...w: number[]) => steady.map((x, i) => w[i - at] ?? x);

  it('leaves out one impossible second, wherever it comes', () => {
    for (const at of [0, 30, 59]) {
      expect(withoutSpikes(having(at, 1900))).toEqual(steady);
      expect(powerCurve(having(at, 1900), [1, 5])).toEqual({ 1: 200, 5: 200 });
    }
  });

  it('keeps sprints and starts, however sudden', () => {
    for (const w of [having(30, 900, 850), having(30, 500, 1100, 700), having(0, 0, 0, 450, 480), having(30, 550)]) expect(withoutSpikes(w)).toEqual(w);
  });
});
