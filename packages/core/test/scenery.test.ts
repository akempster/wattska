import { describe, expect, it } from 'vitest';
import { homeWorld, coastZAt, junctionCurves, riverNear, seaDepth, tarnNear, worldScenery } from '../src/index.ts';

const world = homeWorld();
const s = worldScenery(world)!;
// Road centre lines, and the curves through junctions (their corners are road too).
const roadPts = [...world.roads.flatMap((r) => r.pts.map((p) => ({ ...p, road: r.id }))), ...junctionCurves(world).flatMap((c) => c.pts.map((p) => ({ ...p, road: c.node })))];

describe('Neutron Valley scenery', () => {
  it('keeps the sea clear of every road', () => {
    let worst = Infinity;
    for (const p of roadPts) worst = Math.min(worst, -seaDepth(s.water, p.x, p.z));
    expect(worst).toBeGreaterThan(100);
    // …and the harbour is near the water.
    const hb = world.nodes.find((n) => n.id === 'harbour')!;
    expect(coastZAt(s.water, hb.x) - hb.z).toBeLessThan(250);
  });

  it('has a bridge on the slope of its road, so its deck stays under the wheels from end to end', () => {
    const b = s.water.bridge!;
    const near = world.roads.find((r) => r.id === b.road)!.pts.filter((p) => Math.hypot(p.x - b.x, p.z - b.z) < 20);
    expect(near.length).toBeGreaterThan(2);
    for (const p of near) {
      const along = (p.x - b.x) * Math.cos(b.heading) + (p.z - b.z) * Math.sin(b.heading);
      expect(Math.abs(b.ele + b.grade * along - p.ele)).toBeLessThan(0.05); // the slab is 5 cm down
    }
  });

  it('has a river that meets a road only at its bridge, flows downhill and ends in the sea', () => {
    const b = s.water.bridge!;
    expect(b).not.toBeNull();
    for (const p of roadPts) {
      const near = riverNear(s.water, p.x, p.z);
      if (Math.hypot(p.x - b.x, p.z - b.z) < 50) continue;
      expect(near.dist, `${p.road} at ${Math.round(p.x)},${Math.round(p.z)}`).toBeGreaterThan(35);
    }
    const r = s.water.river;
    for (let i = 1; i < r.length; i++) expect(r[i]!.level).toBeLessThanOrEqual(r[i - 1]!.level + 1e-9);
    expect(seaDepth(s.water, r.at(-1)!.x, r.at(-1)!.z)).toBeGreaterThan(0);
    // The deck stands well clear of the water.
    expect(b.ele - riverNear(s.water, b.x, b.z).level).toBeGreaterThan(3.5);
    process.stderr.write(`bridge on ${b.road} at ${Math.round(b.x)},${Math.round(b.z)} ele ${b.ele.toFixed(1)}\n`);
  });

  it('has a tarn by the Lookout, clear of the roads', () => {
    const t = s.water.tarns[0]!;
    const lookout = homeWorld().nodes.find((n) => n.id === 'lookout')!;
    expect(Math.hypot(t.x - lookout.x, t.z - lookout.z)).toBeLessThan(800);
    for (const p of roadPts) expect(Math.hypot(p.x - t.x, p.z - t.z)).toBeGreaterThan(t.r + 60);
  });

  it('puts landmarks at the named places, off the roads and out of the water', () => {
    const kinds = new Set(s.landmarks.map((l) => l.kind));
    for (const k of ['house', 'church', 'mill', 'quay', 'lighthouse', 'boat', 'fruit-tree', 'barn', 'rock', 'snow', 'cairn', 'willow']) expect(kinds, k).toContain(k);
    for (const l of s.landmarks) {
      if (l.kind === 'boat' || l.kind === 'lighthouse') {
        expect(seaDepth(s.water, l.x, l.z)).toBeGreaterThan(0);
        continue;
      }
      if (l.kind === 'quay' || l.kind === 'snow') continue;
      let d = Infinity;
      for (const p of roadPts) d = Math.min(d, Math.hypot(p.x - l.x, p.z - l.z));
      expect(d, `${l.kind} at ${Math.round(l.x)},${Math.round(l.z)}`).toBeGreaterThan(7);
      expect(seaDepth(s.water, l.x, l.z), l.kind).toBeLessThan(0);
      expect(tarnNear(s.water, l.x, l.z)?.inside ?? -1, `${l.kind} in the tarn`).toBeLessThan(0);
    }
    const counts: Record<string, number> = {};
    for (const l of s.landmarks) counts[l.kind] = (counts[l.kind] ?? 0) + 1;
    process.stderr.write(`${JSON.stringify(counts)}\n`);
  });
});
