import { describe, expect, it } from 'vitest';
import { bestRideHr, maxHrToOffer, peakHr } from '../src/index.ts';

describe('max heart rate from rides', () => {
  it('takes the highest heart rate held for five seconds, ignoring spikes and noise', () => {
    const hr = [150, 160, 170, 182, 183, 184, 185, 186, 240, 199, 180, null, 150];
    // 199 is a one-second glitch, 240 is off the scale; 182–186 held five seconds peaks at 182.
    expect(peakHr(hr)).toBe(182);
    expect(peakHr([150, 151, null, 152])).toBeNull();
    expect(peakHr([])).toBeNull();
  });

  it('only offers a peak above the max, and not one already turned down', () => {
    expect(maxHrToOffer(190, undefined)).toBe(190);
    expect(maxHrToOffer(190, 188)).toBe(190);
    expect(maxHrToOffer(186, 188)).toBeNull();
    expect(maxHrToOffer(190, 188, 190)).toBeNull();
    expect(maxHrToOffer(192, 188, 190)).toBe(192);
    expect(maxHrToOffer(null, 188)).toBeNull();
    expect(maxHrToOffer(104, undefined)).toBeNull();
  });

  it('finds the highest peak across rides', () => {
    expect(bestRideHr([{ id: 'a', facts: { maxHrBpm: 181 } }, { id: 'b', date: '2026-12-01', facts: { maxHrBpm: 189 } }, { id: 'c' }])).toEqual({
      bpm: 189,
      id: 'b',
      date: '2026-12-01',
    });
    expect(bestRideHr([{ id: 'c' }])).toBeNull();
  });
});

describe('time in heart-rate zones', () => {
  it('counts seconds per zone, ignoring gaps and noise', async () => {
    const { hrZoneSeconds } = await import('../src/index.ts');
    // Max 200: 90 → below Z1 (counts as Z1), 110 Z1, 130 Z2, 150 Z3, 170 Z4, 190 Z5.
    expect(hrZoneSeconds([90, 110, 130, 150, 150, 170, 190, null, 250], 200)).toEqual([2, 1, 2, 1, 1]);
  });
});
