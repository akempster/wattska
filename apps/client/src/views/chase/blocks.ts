/**
 * Many small things (hedge pieces, animals, bales) as instanced meshes, grouped in
 * 400 m blocks so only blocks near the camera are drawn.
 */
import * as THREE from 'three';

const BLOCK = 400;
const REACH = BLOCK * 0.71;

export interface Kind {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  shadow?: boolean;
}

export class InstanceBlocks {
  private blocks = new Map<string, { items: { m: THREE.Matrix4; c: THREE.Color }[][]; x: number; z: number }>();
  private shown: { obj: THREE.Object3D; x: number; z: number }[] = [];
  readonly group = new THREE.Group();

  private kinds: Kind[];

  constructor(kinds: Kind[]) {
    this.kinds = kinds;
  }

  /** One instance of kind `k`, at world (x, z) for culling. */
  add(k: number, m: THREE.Matrix4, c: THREE.Color, x: number, z: number): void {
    const bx = Math.floor(x / BLOCK);
    const bz = Math.floor(z / BLOCK);
    const key = `${bx},${bz}`;
    let b = this.blocks.get(key);
    if (!b) {
      b = { items: this.kinds.map(() => []), x: (bx + 0.5) * BLOCK, z: (bz + 0.5) * BLOCK };
      this.blocks.set(key, b);
    }
    b.items[k]!.push({ m, c });
  }

  /** Make the meshes, once everything is added. */
  build(): this {
    for (const b of this.blocks.values()) {
      const g = new THREE.Group();
      b.items.forEach((items, k) => {
        if (!items.length) return;
        const kind = this.kinds[k]!;
        const im = new THREE.InstancedMesh(kind.geo, kind.mat, items.length);
        items.forEach((p, i) => {
          im.setMatrixAt(i, p.m);
          im.setColorAt(i, p.c);
        });
        im.castShadow = kind.shadow ?? true;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        g.add(im);
      });
      this.group.add(g);
      this.shown.push({ obj: g, x: b.x, z: b.z });
    }
    return this;
  }

  /** Show only blocks within `viewM` of the camera. */
  update(camX: number, camZ: number, viewM: number): void {
    const r = viewM + REACH;
    for (const s of this.shown) s.obj.visible = (s.x - camX) ** 2 + (s.z - camZ) ** 2 < r * r;
  }
}
