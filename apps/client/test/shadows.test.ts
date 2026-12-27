import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { trees, within } from '../src/views/chase/furniture.ts';
import type { Ground } from '../src/views/chase/ground.ts';
import { LEVELS } from '../src/views/chase/quality.ts';
import { TreeShadows } from '../src/views/chase/shadows.ts';

// A tree every 10 m along a line.
const spots = Array.from({ length: 200 }, (_, i) => ({ x: i * 10, z: 0, s: 1, c: 0.5, kind: 'fir' as const, copper: false }));
const flat = { surface: () => 0, surfaceAt: () => 0 } as unknown as Ground;

const placed = (t: TreeShadows) => {
  const mesh = t.group.children[0] as THREE.InstancedMesh;
  const m = new THREE.Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => (mesh.getMatrixAt(i, m), Math.round(m.elements[12]!)));
};

describe('shadows', () => {
  it('come only from trees near enough, and only those drawn', () => {
    expect(within(spots, 200, 500, 0, 25)).toEqual([48, 49, 50, 51, 52]);
    expect(within(spots, 50, 500, 0, 25)).toEqual([48, 49]);
  });

  it('are cast by stand-ins in the same places as the trees, picked again as you ride on', () => {
    const t = new TreeShadows(trees(spots, flat), false);
    t.update(500, 0, 25, 200, 20);
    // 25 m, and 20 m more so none is missed before the next pick.
    expect(placed(t)).toEqual([460, 470, 480, 490, 500, 510, 520, 530, 540]);
    t.update(515, 0, 25, 200, 20);
    expect(placed(t)[0]).toBe(460);
    t.update(530, 0, 25, 200, 20);
    expect(placed(t)[0]).toBe(490);
  });

  it('leave each kind of tree to its own', () => {
    const mixed = spots.map((s, i) => ({ ...s, kind: i % 2 ? ('round' as const) : ('fir' as const) }));
    const t = new TreeShadows(trees(mixed, flat), false);
    t.update(500, 0, 25, 51, 0);
    const counts = (t.group.children as THREE.InstancedMesh[]).map((m) => m.count);
    // Of trees 48 to 52, the first 51 of all are drawn: 49 is round, 48 and 50 are firs. Crowns and trunks alike.
    expect(counts).toEqual([1, 1, 2, 2]);
  });

  it('get no dearer going down the quality levels', () => {
    for (let i = 1; i < LEVELS.length; i++) {
      expect(LEVELS[i]!.shadowMap).toBeLessThanOrEqual(LEVELS[i - 1]!.shadowMap);
      expect(LEVELS[i]!.farShadow).toBeLessThanOrEqual(LEVELS[i - 1]!.farShadow);
    }
    // The wide map only ever goes with the sharp one.
    for (const l of LEVELS) if (!l.shadowMap) expect(l.farShadow).toBe(0);
  });
});
