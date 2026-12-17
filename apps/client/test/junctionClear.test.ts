import { describe, expect, it } from 'vitest';
import { builtInWorld, exits } from '@neutron/core';
import { Ground, ROAD_W, signpostSpot, treeSpots, worldRoads } from '../src/views/chase/scene.ts';

describe('junctions in the 3D view', () => {
  const world = builtInWorld();
  const roads = worldRoads(world);
  // The seed and length the scene uses, so these are the trees you see.
  const seed = world.id.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
  const length = roads.lines.reduce((a, l) => a + l.x.length * 10, 0);
  const ground = new Ground(roads.lines, seed);
  ground.mouths = roads.mouths;

  it('have no trees on their asphalt', () => {
    const trees = treeSpots(ground, length, seed);
    expect(trees.length).toBeGreaterThan(5000);
    expect(trees.filter((t) => ground.paved(t.x, t.z))).toEqual([]);
    // The check itself works: without the corners, trees do land on them (with one seed or another).
    const bare = new Ground(roads.lines, seed);
    expect([0, 1, 2, 3].some((k) => treeSpots(bare, length, seed + k).some((t) => ground.paved(t.x, t.z)))).toBe(true);
  });

  it('have their signposts beside the road', () => {
    for (const n of world.nodes) {
      if (exits(world, n.id).length < 3) continue;
      const s = signpostSpot(ground, n);
      expect(s.gap, n.id).toBeGreaterThan(ROAD_W / 2 + 1);
      expect(ground.paved(s.x, s.z), n.id).toBe(false);
    }
  });
});
