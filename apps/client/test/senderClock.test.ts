import { describe, expect, it } from 'vitest';
import { extrapolateSnapshot, type RideSnapshot } from '@wattska/core';
import { SenderClock } from '../src/pages/senderClock.ts';

const EVERY = 250;
const SPEED = 10; // m/s

/** A steady ride seen from another device: `lateMs(i)` is how long snapshot i takes to get here. Returns the steps between views 100 ms apart. */
function watch(lateMs: (i: number) => number, clockOff: number, place: (c: SenderClock, sent: number, at: number) => number): number[] {
  const clock = new SenderClock();
  const sent = Array.from({ length: 400 }, (_, i) => i * EVERY);
  const arrivals = sent.map((t, i) => ({ t, at: t + lateMs(i) }));
  const seen: number[] = [];
  let latest: { d: number; taken: number } | null = null;
  let next = 0;
  for (let now = 0; now < 400 * EVERY; now += 100) {
    while (next < arrivals.length && arrivals[next]!.at <= now) {
      const a = arrivals[next++]!;
      latest = { d: (a.t * SPEED) / 1000, taken: place(clock, a.t + clockOff, a.at) };
    }
    if (!latest) continue;
    const s = { state: 'riding', distanceM: latest.d, lapDistanceM: 0, elapsedMs: 0, movingMs: 0, speedMs: SPEED, routeLengthM: 1e6 } as unknown as RideSnapshot;
    seen.push(extrapolateSnapshot(s, now - latest.taken, true).distanceM);
  }
  return seen.slice(1).map((d, i) => d - seen[i]!);
}

describe("another device's ride", () => {
  // Mostly 10 to 25 ms on the way, and now and then held up. Never overtaken: they're sent one after another.
  const late = (i: number) => (i % 17 === 9 ? 180 : 10 + ((i * 7) % 16));

  it('moves on steadily when a snapshot is held up on the way', () => {
    for (const off of [0, 5_000_000, -90_000]) {
      const steps = watch(late, off, (c, sent, at) => c.placed(sent, at)).slice(20);
      expect(Math.min(...steps)).toBeGreaterThan(0.95); // 1 m each 100 ms
      expect(Math.max(...steps)).toBeLessThan(1.05);
    }
  });

  it('used to be pulled back by it, which this test must be able to see', () => {
    const steps = watch(late, 0, (_c, _sent, at) => at);
    expect(Math.min(...steps)).toBeLessThan(-0.2);
    expect(Math.max(...steps)).toBeGreaterThan(2);
  });

  it('is placed no later than it got here, and an old one first does no harm', () => {
    const c = new SenderClock();
    expect(c.placed(1000, 21_000)).toBe(21_000); // kept by the server for a screen that joins late
    expect(c.placed(20_000, 20_010 + 1000)).toBe(21_010);
    expect(c.placed(20_250, 21_400)).toBe(21_260);
  });

  it('gets over either clock being set', () => {
    for (const jump of [60_000, -60_000]) {
      const c = new SenderClock();
      let t = 0;
      for (; t < 10_000; t += EVERY) c.placed(t, t + 15);
      const errors: number[] = [];
      for (const end = t + 5000; t < end; t += EVERY) errors.push(Math.abs(t + jump + 15 - c.placed(t, t + jump + 15)));
      expect(Math.max(...errors.slice(4))).toBeLessThan(5);
    }
  });

  it('makes nothing of a snapshot without a time', () => {
    expect(new SenderClock().placed(undefined as unknown as number, 500)).toBe(500);
  });
});
