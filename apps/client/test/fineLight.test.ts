import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { driftClouds, lightLand, lightsOut, sunlight, sunnier } from '../src/views/chase/fine/light.ts';
import { LOOKS, mixLook } from '../src/views/chase/sky.ts';

const up = new THREE.Vector3(0.8, 0.5, 0.33);

describe('fine light', () => {
  it('sets a stronger sun against darker shade when the sky is clear, most of all with the sun low', () => {
    const stronger = (k: 'midday' | 'morning' | 'sunset') => sunnier(LOOKS[k]).sunIntensity / LOOKS[k].sunIntensity;
    expect(stronger('midday')).toBeGreaterThan(1.3);
    expect(stronger('sunset')).toBeGreaterThan(stronger('midday'));
    expect(sunnier(LOOKS.midday).hemiIntensity).toBeLessThan(LOOKS.midday.hemiIntensity);
  });

  it('leaves cloud and rain as they are, and comes on smoothly between', () => {
    expect(sunnier(LOOKS.overcast)).toEqual(LOOKS.overcast);
    expect(sunnier(LOOKS.rain)).toEqual(LOOKS.rain);
    let last = LOOKS.overcast.sunIntensity;
    for (let t = 0.05; t <= 1; t += 0.05) {
      const now = sunnier(mixLook(LOOKS.overcast, LOOKS.afternoon, t)).sunIntensity;
      expect(now).toBeGreaterThan(last);
      expect(now - last).toBeLessThan(0.4);
      last = now;
    }
  });

  it('has cloud shadows only when the sun is out, and puts them away afterwards', () => {
    const noise = new THREE.Texture();
    lightLand(LOOKS.overcast, up, noise);
    expect(sunlight.uCloudDark.value).toBe(0);
    lightLand(LOOKS.midday, up, noise);
    expect(sunlight.uCloudDark.value).toBeGreaterThan(0.5);
    driftClouds(100);
    expect(sunlight.uCloudAt.value.length()).toBeGreaterThan(0.1);
    lightsOut(new THREE.Texture()); // not the view that's showing
    expect(sunlight.uCloudDark.value).toBeGreaterThan(0.5);
    lightsOut(noise);
    expect(sunlight.uCloudDark.value).toBe(0);
    expect(sunlight.uHazeGlow.value).toBe(0);
  });
});
