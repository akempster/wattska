import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { riderLook } from '@wattska/core';
import { Bike } from '../src/views/chase/fine/bike.ts';
import type { Kit } from '../src/views/chase/fine/kit.ts';
import { Loft, tube } from '../src/views/chase/fine/loft.ts';
import { BIKE, bodyAt, V } from '../src/views/chase/skeleton.ts';

// The materials draw their pictures on a canvas, which tests don't have.
const mats = new Map<string | symbol, THREE.Material>();
const kit = new Proxy({} as Kit, { get: (_, k) => mats.get(k) ?? mats.set(k, new THREE.MeshStandardMaterial()).get(k) });

describe('fine rider shapes', () => {
  it('faces outwards all round, whichever way a tube runs', () => {
    for (const to of [V(1, 0), V(-1, 0.2), V(0.3, 1, 0.4), V(0, -1)]) {
      const rings = [0, 0.5, 1].map((t) => ({ p: to.clone().multiplyScalar(t), under: 0.1, over: 0.15, side: 0.12, roll: 0.2 }));
      const { geo } = new Loft(3, 12).set(rings);
      const pos = geo.attributes.position!;
      const nor = geo.attributes.normal!;
      const idx = geo.index!;
      const v = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) => new THREE.Vector3().fromBufferAttribute(a, i);
      for (let i = 13; i < 26; i++) expect(v(pos, i).sub(rings[1]!.p).dot(v(nor, i))).toBeGreaterThan(0);
      for (let f = 0; f < idx.count; f += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => idx.getX(f + k)) as [number, number, number];
        const face = v(pos, b).sub(v(pos, a)).cross(v(pos, c).sub(v(pos, a)));
        expect(face.dot(v(nor, a))).toBeGreaterThan(0);
      }
    }
  });

  it('keeps its shape where an edge turns in round the same middle', () => {
    const r = { p: V(0, 0), under: 0.1, over: 0.1, side: 0.1 };
    const { geo } = new Loft(3, 8).set([{ ...r, under: 0.09, over: 0.09, side: 0.09 }, r, { ...r, p: V(1, 0) }]);
    const pos = geo.attributes.position!;
    for (let j = 0; j < 8; j++) expect(Math.hypot(pos.getY(j), pos.getZ(j))).toBeCloseTo(0.09);
  });

  it('closes its tubes without bad numbers', () => {
    const g = tube([V(0, 0), V(0.1, 0.2), V(0.3, 0.2)], () => [0.01, 0.02]);
    for (const k of ['position', 'normal']) expect([...g.attributes[k]!.array].every(Number.isFinite)).toBe(true);
  });
});

describe('fine bike', () => {
  const chainAt = (b: Bike) => {
    let chain!: THREE.InstancedMesh;
    b.group.traverse((o) => o instanceof THREE.InstancedMesh && (chain = o));
    const m = new THREE.Matrix4();
    return Array.from({ length: chain.count }, (_, i) => {
      chain.getMatrixAt(i, m);
      return new THREE.Vector3().setFromMatrixPosition(m);
    });
  };

  it('runs the chain with the pedals: forwards along the top', () => {
    const bike = new Bike(kit, riderLook({}));
    const at = (crank: number) => {
      bike.pose(crank, bodyAt(crank, false).legs, 0);
      return chainAt(bike);
    };
    const before = at(1);
    const after = at(1 - 0.02); // pedalling turns the angle down
    const mid = (BIKE.bb.x + BIKE.rear.x) / 2;
    const top = before.findIndex((p) => Math.abs(p.x - mid) < 0.01 && p.y > BIKE.bb.y);
    expect(after[top]!.x - before[top]!.x).toBeCloseTo(0.02 * 0.098, 4);
    // Every link stays a link's length from the next.
    after.forEach((p, i) => expect(p.distanceTo(after[(i + 1) % after.length]!)).toBeLessThan(0.0135));
    bike.dispose();
  });

  it('is built for every kind of wheel', () => {
    for (const wheels of ['shallow', 'deep', 'deeper', 'disc'] as const) {
      const bike = new Bike(kit, { ...riderLook({}), wheels });
      bike.pose(0.6, bodyAt(0.6, false).legs, 3);
      const box = new THREE.Box3().setFromObject(bike.group, true);
      expect(box.min.y).toBeCloseTo(0, 2);
      expect(box.max.x - box.min.x).toBeCloseTo(0.983 + 0.68, 1);
      bike.dispose();
    }
  });
});
