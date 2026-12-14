import { describe, expect, it } from 'vitest';
import { LOOKS, SKY_PREFS, lookAtHour, mixColour, skyLook } from '../src/views/chase/sky.ts';

describe('sky looks', () => {
  it('has a look for every fixed choice', () => {
    for (const p of SKY_PREFS) if (p.id !== 'auto') expect(LOOKS[p.id]).toBeDefined();
  });

  it('mixes colours', () => {
    expect(mixColour('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixColour('#102030', '#102030', 0.3)).toBe('#102030');
  });

  it('follows the time of day without jumps', () => {
    let prev = lookAtHour(0);
    for (let m = 1; m <= 24 * 60; m++) {
      const l = lookAtHour(m / 60);
      expect(Math.abs(l.sunElevDeg - prev.sunElevDeg)).toBeLessThan(0.5);
      // Bearings compared round the circle (dawn's 140° is -220° by the end of the night).
      const turn = Math.abs(((l.sunAzDeg - prev.sunAzDeg + 540) % 360) - 180);
      expect(turn).toBeLessThan(1);
      expect(Math.abs(l.sunIntensity - prev.sunIntensity)).toBeLessThan(0.02);
      prev = l;
    }
  });

  it('is high at midday, low at sunset, holds at dusk in the evening, and eases round to dawn by 6', () => {
    expect(lookAtHour(12.5).sunElevDeg).toBe(LOOKS.midday.sunElevDeg);
    expect(lookAtHour(18.5).sunElevDeg).toBe(LOOKS.sunset.sunElevDeg);
    const late = lookAtHour(23.5);
    expect(late).toEqual(lookAtHour(0.5));
    expect(lookAtHour(5.99).sunElevDeg).toBeCloseTo(LOOKS.sunset.sunElevDeg, 1);
    expect(late.sunIntensity).toBeGreaterThan(0.5); // still light enough to ride by
    expect(late.sunElevDeg).toBeGreaterThan(0);
  });

  it('only rains when asked, and hides the sun under cloud', () => {
    expect(skyLook('rain').rain).toBe(1);
    expect(skyLook('overcast').disc).toBe(0);
    for (let h = 0; h < 24; h++) expect(lookAtHour(h).rain).toBe(0);
  });

  it('Auto uses the local clock', () => {
    expect(skyLook('auto', new Date(2026, 11, 14, 12, 30))).toEqual(lookAtHour(12.5));
  });
});
