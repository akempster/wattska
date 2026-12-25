import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { homeWorld } from '@neutron/core';
import { trees } from '../src/views/chase/furniture.ts';
import { Ground, groundMesh, treeSpots, worldRoads } from '../src/views/chase/scene.ts';

describe('trees', () => {
  const { lines, mouths } = worldRoads(homeWorld());
  const g = new Ground(lines, 7);
  g.mouths = mouths;
  const spots = treeSpots(g, 20_000, 7);

  it("won't be planted before there is ground to stand on", () => {
    expect(() => trees(spots, g)).toThrow(/ground/);
  });

  it('stand on the ground as it is drawn, not above it', () => {
    const land = groundMesh(g, lines, mouths);
    const [crowns] = trees(spots, g).children as THREE.InstancedMesh[];
    const m = new THREE.Matrix4();
    const at = new THREE.Vector3();
    land.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    let looked = 0;
    for (let i = 0; i < spots.length; i += Math.ceil(spots.length / 25)) {
      crowns!.getMatrixAt(i, m);
      at.setFromMatrixPosition(m);
      ray.set(new THREE.Vector3(at.x, 5000, at.z), down);
      const hit = ray.intersectObject(land)[0];
      if (!hit) continue; // past the ground's edge
      expect(Math.abs(hit.point.y - at.y)).toBeLessThan(0.5);
      looked++;
    }
    expect(looked).toBeGreaterThan(15);
  });
});
