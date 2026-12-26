import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { hedgePiece } from '../src/views/chase/fine/hedge.ts';
import { broadleaf, conifer } from '../src/views/chase/fine/trees.ts';

const box = (g: THREE.BufferGeometry) => new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
const triangles = (g: THREE.BufferGeometry) => g.getIndex()!.count / 3;

describe('fine trees', () => {
  const oak = { seed: 11, foot: 2.2, top: 10.5, spread: 4.1, trunk: 0.3, leaf: '#5d8f3a', bark: '#7a6a55' };
  const fir = { seed: 7, height: 12, foot: 1.1, spread: 2.7, trunk: 0.21, leaf: '#477348', bark: '#6d5440' };
  const shapes = { oak: ([0, 1, 2] as const).map((d) => broadleaf(oak, d)), fir: ([0, 1, 2] as const).map((d) => conifer(fir, d)) };

  it('keep their outline as they get simpler, for far fewer triangles', () => {
    for (const [full, mid, least] of Object.values(shapes) as [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry][]) {
      expect(triangles(mid)).toBeLessThan(triangles(full) * 0.5);
      expect(triangles(least)).toBeLessThan(triangles(mid) * 0.5);
      const a = box(full).getSize(new THREE.Vector3());
      const b = box(least).getSize(new THREE.Vector3());
      expect(Math.abs(b.y / a.y - 1)).toBeLessThan(0.25);
      expect(Math.abs(b.x / a.x - 1)).toBeLessThan(0.35);
    }
  });

  it('have a root in the ground and no broken corners', () => {
    for (const g of [...shapes.oak, ...shapes.fir, hedgePiece()]) {
      for (const name of ['position', 'normal', 'uv', 'color']) expect((g.getAttribute(name).array as Float32Array).every(Number.isFinite)).toBe(true);
      expect(box(g).min.y).toBeLessThan(0.05);
    }
  });
});
