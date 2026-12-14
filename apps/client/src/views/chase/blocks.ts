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
  /** A per-instance float attribute of this name, starting at 1 (for a shader to read). */
  instanceAttr?: string;
}

/** Where an added instance ended up, once the meshes are built: to move or change it later. */
export interface InstanceHandle {
  mesh: THREE.InstancedMesh | null;
  i: number;
}

export class InstanceBlocks {
  private blocks = new Map<string, { items: { m: THREE.Matrix4; c: THREE.Color; h: InstanceHandle }[][]; x: number; z: number }>();
  private shown: { obj: THREE.Object3D; x: number; z: number; scale?: number }[] = [];
  readonly group = new THREE.Group();

  private kinds: Kind[];

  constructor(kinds: Kind[]) {
    this.kinds = kinds;
  }

  /** One instance of kind `k`, at world (x, z) for culling. */
  add(k: number, m: THREE.Matrix4, c: THREE.Color, x: number, z: number): InstanceHandle {
    const bx = Math.floor(x / BLOCK);
    const bz = Math.floor(z / BLOCK);
    const key = `${bx},${bz}`;
    let b = this.blocks.get(key);
    if (!b) {
      b = { items: this.kinds.map(() => []), x: (bx + 0.5) * BLOCK, z: (bz + 0.5) * BLOCK };
      this.blocks.set(key, b);
    }
    const h: InstanceHandle = { mesh: null, i: 0 };
    b.items[k]!.push({ m, c, h });
    return h;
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
          p.h.mesh = im;
          p.h.i = i;
        });
        if (kind.instanceAttr)
          im.geometry = kind.geo.clone().setAttribute(
            kind.instanceAttr,
            new THREE.InstancedBufferAttribute(new Float32Array(items.length).fill(1), 1),
          );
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

  /** A whole object (one per block, say) shown like the blocks, out to `scale` × the view distance. */
  addObject(obj: THREE.Object3D, x: number, z: number, scale = 1): void {
    this.group.add(obj);
    this.shown.push({ obj, x, z, scale });
  }

  /** Show only blocks within `viewM` of the camera. */
  update(camX: number, camZ: number, viewM: number): void {
    for (const s of this.shown) {
      const r = viewM * (s.scale ?? 1) + REACH;
      s.obj.visible = (s.x - camX) ** 2 + (s.z - camZ) ** 2 < r * r;
    }
  }
}
