/** Barriers across the ends of locked roads: red and white boards and a "Road closed" sign. */
import * as THREE from 'three';
import { junctionCurves, type World } from '@wattska/core';

/** At least this far along the road from the junction (m)… */
const BACK_M = 34;
/** …and this far past where the junction's rounded corners meet the road, so a barrier never stands in the junction's asphalt. */
const PAST_CORNER_M = 6;

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const stripes = () =>
  canvasTexture(512, 32, (c) => {
    c.fillStyle = '#f4f4f0';
    c.fillRect(0, 0, 512, 32);
    c.fillStyle = '#d32f2f';
    for (let x = -32; x < 544; x += 64) {
      c.beginPath();
      c.moveTo(x, 32);
      c.lineTo(x + 32, 32);
      c.lineTo(x + 64, 0);
      c.lineTo(x + 32, 0);
      c.fill();
    }
  });

const closed = () =>
  canvasTexture(512, 160, (c) => {
    c.fillStyle = '#d32f2f';
    c.fillRect(0, 0, 512, 160);
    c.strokeStyle = '#fff';
    c.lineWidth = 8;
    c.strokeRect(10, 10, 492, 140);
    c.fillStyle = '#fff';
    c.font = '700 74px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('Road closed', 256, 84);
  });

export class Barriers {
  readonly group = new THREE.Group();
  private readonly byRoad = new Map<string, THREE.Group>();
  private shown = '';

  constructor(world: World, roadW: number, surface: (x: number, z: number) => number) {
    const wide = roadW + 1.2;
    const boardGeo = new THREE.BoxGeometry(wide, 0.34, 0.06);
    const legGeo = new THREE.BoxGeometry(0.1, 1.5, 0.1);
    const signGeo = new THREE.PlaneGeometry(2.6, 0.82);
    const boardMat = new THREE.MeshLambertMaterial({ map: stripes() });
    const legMat = new THREE.MeshLambertMaterial({ color: '#d9d9d6' });
    const signMat = new THREE.MeshLambertMaterial({ map: closed() });
    const curves = junctionCurves(world);
    /** How far out from its junction a road's corners reach, at the end it leaves from (reverse: its far end). */
    const corner = (road: string, reverse: boolean, node: string) =>
      Math.max(0, ...curves.filter((c) => c.node === node && c.ways.some((w) => w.road === road && w.reverse === reverse)).map((c) => c.cut));
    for (const road of world.roads) {
      const g = new THREE.Group();
      for (const [pts, back] of [
        [road.pts, Math.max(BACK_M, corner(road.id, false, road.from) + PAST_CORNER_M)],
        [[...road.pts].reverse(), Math.max(BACK_M, corner(road.id, true, road.to) + PAST_CORNER_M)],
      ] as const) {
        let s = 0;
        const i = pts.findIndex((p, k) => k > 0 && (s += Math.hypot(p.x - pts[k - 1]!.x, p.z - pts[k - 1]!.z)) >= back);
        if (i < 0) continue;
        const p = pts[i]!;
        const q = pts[i - 1]!;
        const one = new THREE.Group();
        one.position.set(p.x, Math.max(p.ele, surface(p.x, p.z)), p.z);
        one.rotation.y = Math.atan2(q.x - p.x, q.z - p.z); // +z faces the junction
        for (const y of [0.65, 1.2]) {
          const b = new THREE.Mesh(boardGeo, boardMat);
          b.position.y = y;
          b.castShadow = true;
          one.add(b);
        }
        for (const x of [-wide / 2 + 0.3, 0, wide / 2 - 0.3]) {
          const l = new THREE.Mesh(legGeo, legMat);
          l.position.set(x, 0.75, -0.09);
          one.add(l);
        }
        for (const side of [1, -1]) {
          const sign = new THREE.Mesh(signGeo, signMat);
          sign.position.set(0, 1.95, side * 0.05);
          if (side < 0) sign.rotation.y = Math.PI;
          one.add(sign);
        }
        g.add(one);
      }
      g.visible = false;
      this.byRoad.set(road.id, g);
      this.group.add(g);
    }
  }

  /** Stand across these roads and no others. */
  show(locked: readonly string[]): void {
    const key = locked.join();
    if (key === this.shown) return;
    this.shown = key;
    for (const [id, g] of this.byRoad) g.visible = locked.includes(id);
  }
}
