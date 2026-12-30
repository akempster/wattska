import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { homeWorld, worldScenery } from '@wattska/core';
import { Country, type TreeKind } from '../src/views/chase/country.ts';

const world = homeWorld();
const scenery = worldScenery(world)!;
const country = new Country(scenery.areas);
/** The middle of a road. */
const on = (id: string, f = 0.5) => {
  const { pts } = world.roads.find((r) => r.id === id)!;
  return pts[Math.floor(f * (pts.length - 1))]!;
};
const mix = (p: { x: number; z: number }) => {
  const n: Record<TreeKind | 'copper', number> = { round: 0, fir: 0, poplar: 0, pine: 0, copper: 0 };
  for (let i = 0; i < 400; i++) {
    const t = country.tree(p.x, p.z, 0, (i + 0.5) / 400, ((i * 7) % 400) / 400);
    n[t.kind]++;
    if (t.copper) n.copper++;
  }
  return n;
};

describe('country', () => {
  it('has trees of its own in each part of the valley', () => {
    expect(mix(on('ridge-road')).fir).toBeGreaterThan(300);
    expect(mix(on('coast-road')).pine).toBeGreaterThan(200);
    expect(mix(on('beech-hill', 0.3)).copper).toBeGreaterThan(120);
    expect(mix(on('mill-lane', 0.1)).round).toBeGreaterThan(250);
    expect(mix(on('estuary-road', 0.2)).poplar).toBeGreaterThan(100);
  });

  it('colours the grass differently by the sea, in the hills and round the village', () => {
    const at = (id: string, f?: number) => country.grass(new THREE.Color('#6aa84f'), on(id, f).x, on(id, f).z).getHex();
    expect(new Set([at('coast-road'), at('ridge-road'), at('mill-lane', 0.1), at('beech-hill', 0.3), at('high-street', 0.9)]).size).toBe(5);
  });

  it('has thick woods under the beeches and few trees by the sea', () => {
    const [beech, sea] = [on('beech-hill', 0.3), on('coast-road')];
    expect(country.woods(beech.x, beech.z)).toBeGreaterThan(20);
    expect(country.woods(sea.x, sea.z)).toBeLessThan(-10);
  });

  it("goes by height on a rider's own route: broad trees low down, firs up high", () => {
    const own = new Country();
    expect(own.tree(0, 0, 50, 0.4, 0.5).kind).toBe('round');
    expect(own.tree(0, 0, 600, 0.4, 0.5).kind).toBe('fir');
  });

  it('is given for every road outside the village but the shop lanes', () => {
    const given = (r: (typeof world.roads)[number]) => scenery.areas.some((a) => a.x === r.pts[0]!.x && a.z === r.pts[0]!.z);
    expect(world.roads.filter((r) => !r.ringOf && !r.shop && r.from !== 'village' && r.to !== 'village' && !given(r)).map((r) => r.id)).toEqual([]);
  });
});
