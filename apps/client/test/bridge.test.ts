import { describe, expect, it } from 'vitest';
import { homeWorld, worldScenery } from '@neutron/core';
import { BRIDGE_HALF, carveForWater } from '../src/views/chase/landmarks.ts';
import { besideBridges, DEEP_BANK_M, Ground, worldLines } from '../src/views/chase/scene.ts';

describe('the bridge meets the land', () => {
  const water = worldScenery(homeWorld())!.water;
  const b = water.bridge!;
  const lines = worldLines(homeWorld());
  const span = { x: b.x, z: b.z, r: BRIDGE_HALF };

  it('has banks right up to both its ends and none across it', () => {
    const cut = lines.map((l) => besideBridges(l, [span])).filter((p) => p.length > 1);
    expect(cut).toHaveLength(1);
    const [up, on] = cut[0]!;
    const from = (x: number, z: number) => Math.hypot(x - b.x, z - b.z);
    expect(from(up!.x[up!.x.length - 1]!, up!.z[up!.z.length - 1]!)).toBeCloseTo(BRIDGE_HALF, 0);
    expect(from(on!.x[0]!, on!.z[0]!)).toBeCloseTo(BRIDGE_HALF, 0);
  });

  it('has banks deep enough to reach the ground there', () => {
    const g = new Ground(lines, 7);
    g.shape = (x, z, h, d) => carveForWater(water, x, z, h, d);
    for (const side of [-1, 1]) {
      const a = side * BRIDGE_HALF;
      const road = b.ele + b.grade * a;
      expect(road - g.height(b.x + Math.cos(b.heading) * a, b.z + Math.sin(b.heading) * a).h).toBeLessThan(DEEP_BANK_M - 1);
    }
  });
});
