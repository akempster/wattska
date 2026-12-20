import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundShade, rising, shadeByHeight } from '../src/views/chase/shade.ts';

const mesh = (s: GroundShade) => s.group.children[0] as THREE.Mesh;

describe('ambient shading', () => {
  it('darkens a model towards its feet', () => {
    const g = shadeByHeight(new THREE.BoxGeometry(1, 2, 1).translate(0, 1, 0), rising(0.5, 1, 2));
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    for (let i = 0; i < pos.count; i++) expect(col.getX(i)).toBeCloseTo(pos.getY(i) > 1 ? 1 : 0.5);
  });

  it('lies on the ground, dark in the middle and clear at the rim', () => {
    const s = new GroundShade((x) => x * 0.1);
    s.disc(50, 50, 3, 0.6);
    const g = mesh(s.build()).geometry;
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    expect(col.itemSize).toBe(4);
    expect(col.getW(0)).toBeCloseTo(0.6);
    for (let i = 0; i < pos.count; i++) expect(pos.getY(i) - pos.getX(i) * 0.1).toBeCloseTo(0.04);
    for (let i = 1; i < pos.count; i++) expect(col.getW(i)).toBe(0);
  });

  it('drops the patches of trees a lower level leaves out, and keeps the rest', () => {
    const s = new GroundShade(() => 0);
    s.strip([{ x: 10, z: 10 }, { x: 20, z: 10 }], 1, 1, 0.5);
    for (const n of [3, 40, 700]) s.tree(n, 50 + n / 10, 50, 2, 0.5);
    const g = mesh(s.build()).geometry;
    const all = g.index!.count;
    s.setTrees(1000);
    expect(g.drawRange.count).toBe(all);
    s.setTrees(40);
    expect(g.drawRange.count).toBe(all - 2 * 24);
    s.setTrees(0);
    expect(g.drawRange.count).toBe(all - 3 * 24);
  });

  it('is only drawn near the camera', () => {
    const s = new GroundShade(() => 0);
    s.disc(100, 100, 2, 0.5);
    s.disc(1500, 100, 2, 0.5);
    s.build().update(100, 100, 250);
    expect(s.group.children.map((c) => c.visible)).toEqual([true, false]);
  });
});
