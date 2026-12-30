import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { homeWorld } from '@wattska/core';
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
    const planted = trees(spots, g);
    expect(planted.stands.length).toBeGreaterThan(1);
    const m = new THREE.Matrix4();
    const at = new THREE.Vector3();
    land.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    let looked = 0;
    for (const s of planted.stands)
      for (let i = 0; i < s.from.length; i += Math.ceil(s.from.length / 12)) {
        m.fromArray(s.place, i * 16);
        at.setFromMatrixPosition(m);
        ray.set(new THREE.Vector3(at.x, 5000, at.z), down);
        const hit = ray.intersectObject(land)[0];
        if (!hit) continue; // past the ground's edge
        expect(Math.abs(hit.point.y - at.y)).toBeLessThan(0.5);
        looked++;
      }
    expect(looked).toBeGreaterThan(15);
  });

  it('are drawn only where the haze does not hide them, the first ones first', () => {
    groundMesh(g, lines, mouths);
    const planted = trees(spots, g);
    const drawn = () => planted.stands.reduce((n, s) => n + s.meshes[0]!.count, 0);
    const p = spots[0]!;
    const ahead = (r: number, fx: number) => spots.filter((s) => Math.hypot(s.x - p.x, s.z - p.z) < r && (s.x - p.x) * fx > 0).length;
    for (const fx of [1, -1]) {
      planted.see(p.x, p.z, fx, 0, 1500, spots.length);
      expect(drawn()).toBeGreaterThanOrEqual(ahead(1500, fx));
      expect(drawn()).toBeLessThan(spots.length / 2);
    }
    // A step or a glance aside picks nothing new; a level with fewer trees does.
    const before = drawn();
    planted.see(p.x + 50, p.z, -1, 0.1, 1500, spots.length);
    expect(drawn()).toBe(before);
    planted.see(p.x, p.z, -1, 0, 1e6, 100);
    expect(drawn()).toBeLessThanOrEqual(100);
  });
});
