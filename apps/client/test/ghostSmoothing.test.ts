import { describe, expect, it } from 'vitest';
import type { RideSnapshot } from '@wattska/core';
import { GhostSmoother } from '../src/views/ghostSmoothing.ts';

const snap = (d: number, state: RideSnapshot['state'] = 'riding') =>
  ({ state, autoPaused: false, ghosts: [{ id: 'bot', label: 'bot', kind: 'bot', distanceM: d, gapS: 0 }] }) as unknown as RideSnapshot;

/** Run at 60 fps with snapshots every 100 ms, ghost at 10 m/s; return drawn positions. */
function run(state: RideSnapshot['state'] = 'riding') {
  const sm = new GhostSmoother();
  const drawn: number[] = [];
  for (let f = 0; f <= 120; f++) {
    const t = f * (1000 / 60);
    const d = 100 + Math.floor(t / 100) * 1; // steps of 1 m every 100 ms
    drawn.push(sm.update(snap(d, state), t)[0]!.distanceM);
  }
  return drawn;
}

describe('ghost smoothing', () => {
  it('moves a ghost every frame instead of in snapshot steps', () => {
    const drawn = run().slice(30);
    const steps = drawn.slice(1).map((d, i) => d - drawn[i]!);
    // Every frame moves forward by roughly 10 m/s ÷ 60, never stalls and never leaps.
    for (const s of steps) {
      expect(s).toBeGreaterThan(0.05);
      expect(s).toBeLessThan(0.4);
    }
  });

  it('does not run ahead of the last update while paused', () => {
    const sm = new GhostSmoother();
    let d = 0;
    for (let f = 0; f < 60; f++) d = sm.update(snap(100 + (f < 30 ? f : 30), 'paused'), f * 16)[0]!.distanceM;
    expect(d).toBeLessThanOrEqual(130);
  });

  it('settles on a ghost that has stopped', () => {
    const sm = new GhostSmoother();
    let t = 0;
    for (let i = 0; i < 20; i++, t += 100) sm.update(snap(100 + i), t);
    let d = 0;
    for (let i = 0; i < 200; i++, t += 16) d = sm.update(snap(119), t)[0]!.distanceM;
    expect(d).toBeCloseTo(119, 1);
  });
});
