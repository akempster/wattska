import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { homeWorld, seaDepth, worldScenery } from '@wattska/core';
import { sceneryMeshes } from '../src/views/chase/landmarks.ts';
import { NO_SURF, rippleData, WATER_AT, WaterLook } from '../src/views/chase/water.ts';

describe('water', () => {
  it('ripples about level, without running off the scale', () => {
    const px = rippleData();
    for (const c of [0, 1]) {
      const v = Array.from({ length: px.length / 4 }, (_, i) => px[i * 4 + c]!);
      expect(v.reduce((a, b) => a + b, 0) / v.length / 255).toBeCloseTo(0.5, 1);
      expect(v.filter((x) => x === 0 || x === 255).length / v.length).toBeLessThan(0.01);
    }
  });

  it('knows how far offshore the sea is, and leaves surf off the river and the tarns', () => {
    const all = worldScenery(homeWorld())!;
    const s = { ...all, landmarks: all.landmarks.filter((l) => l.kind !== 'bike-shop') }; // their signs are painted on a canvas
    const g = sceneryMeshes(s, () => 0, { minX: 0, maxX: 4000 }, 6, [], new WaterLook()).group;
    const wet = g.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && !!o.geometry.getAttribute(WATER_AT));
    expect(wet).toHaveLength(2 + s.water.tarns.length);
    const [sea, ...rest] = wet;
    const pos = sea!.geometry.getAttribute('position');
    const at = sea!.geometry.getAttribute(WATER_AT);
    for (let i = 0; i < pos.count; i += 97) expect(at.getZ(i)).toBeCloseTo(seaDepth(s.water, pos.getX(i), pos.getZ(i)), 1);
    for (const m of rest) {
      const a = m.geometry.getAttribute(WATER_AT);
      for (let i = 0; i < a.count; i++) expect(a.getZ(i)).toBe(NO_SURF);
    }
  });
});
