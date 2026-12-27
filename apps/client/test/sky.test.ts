import { describe, expect, it } from 'vitest';
import { LOOKS, SKY_PREFS, autoLook, autoSky, hazeColour, lookAtHour, mixColour, skyLook, weathered } from '../src/views/chase/sky.ts';

describe('sky looks', () => {
  it('has a look for every fixed choice', () => {
    for (const p of SKY_PREFS) if (p.id !== 'auto') expect(LOOKS[p.id]).toBeDefined();
  });

  it('mixes colours', () => {
    expect(mixColour('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixColour('#102030', '#102030', 0.3)).toBe('#102030');
  });

  it('gives far country the colour of the sky above it, so it never looks like snow', () => {
    const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const looks = [...Object.values(LOOKS), ...Array.from({ length: 24 }, (_, h) => lookAtHour(h))];
    for (const l of looks) {
      // The sky as drawn where the land's edge usually is, a little above the middle of the screen.
      const sky = rgb(mixColour(l.skyTop, l.skyMid, 0.45 / 0.55));
      rgb(hazeColour(l)).forEach((v, i) => expect(Math.abs(v - sky[i]!)).toBeLessThan(40));
    }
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

  it('Auto is the same for the same moment (on every device)', () => {
    const at = new Date(2026, 11, 14, 19, 30);
    expect(skyLook('auto', at)).toEqual(autoLook(new Date(at.getTime())));
  });
});

describe('Auto sky varies', () => {
  const DAY = 86_400_000;
  const start = new Date(2026, 0, 1, 19, 0).getTime();

  it('riding at the same time each day, the light and weather differ', () => {
    const days = Array.from({ length: 60 }, (_, d) => autoSky(new Date(start + d * DAY)));
    const hours = days.map((a) => a.hour);
    expect(Math.max(...hours) - Math.min(...hours)).toBeGreaterThan(4);
    expect(days.filter((a) => a.cloud < 0.1).length).toBeGreaterThan(20);
    expect(days.filter((a) => a.cloud > 0.9).length).toBeGreaterThan(5);
    expect(days.filter((a) => a.rain > 0.5).length).toBeGreaterThan(2);
  });

  it('never stays on one look for a whole week', () => {
    const weather = new Set<string>();
    for (let h = 0; h < 24 * 7; h++) {
      const a = autoSky(new Date(start + h * 3_600_000));
      weather.add(a.rain > 0.5 ? 'rain' : a.cloud > 0.5 ? 'cloud' : 'clear');
    }
    expect(weather.size).toBeGreaterThan(1);
  });

  it('changes gradually, so clouds take minutes to roll in and a ride never jumps', () => {
    let prev = autoLook(new Date(start));
    for (let m = 1; m <= 30 * 24 * 60; m++) {
      const l = autoLook(new Date(start + m * 60_000));
      expect(Math.abs(l.sunElevDeg - prev.sunElevDeg)).toBeLessThan(0.8);
      expect(Math.abs(l.sunIntensity - prev.sunIntensity)).toBeLessThan(0.3);
      expect(Math.abs(l.rain - prev.rain)).toBeLessThan(0.25);
      expect(Math.abs(l.fogFarScale - prev.fogFarScale)).toBeLessThan(0.2);
      prev = l;
    }
  });

  it('cloud leaves the sun where it is and dims it, keeping dusk dim', () => {
    const dusk = lookAtHour(21);
    const wet = weathered(dusk, 1, 1);
    expect(wet.sunElevDeg).toBe(dusk.sunElevDeg);
    expect(wet.rain).toBe(1);
    expect(wet.disc).toBe(0);
    expect(wet.hemiIntensity).toBeLessThan(LOOKS.rain.hemiIntensity);
    expect(weathered(dusk, 0, 0)).toBe(dusk);
  });
});
