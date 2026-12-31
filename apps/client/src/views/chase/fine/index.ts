/**
 * The fine level ("Grand Tour"): the same world as the others, with real foliage, grass across the
 * fields, stone, clouds, and light that glows and gathers in corners. For a computer with a big
 * graphics card, usually one drawing for another screen (see docs/derny.md). scene.ts only
 * knows this file, and only downloads it when the level is chosen.
 */
import * as THREE from 'three';
import type { Landmark, RiderLook } from '@wattska/core';
import type { TreeSpot } from '../furniture.ts';
import type { Ground } from '../ground.ts';
import type { FineBoundaries } from '../hedges.ts';
import type { SkyLook } from '../sky.ts';
import { dress, dressHills, glass } from './buildings.ts';
import { Clouds } from './clouds.ts';
import { FineCyclist } from './cyclist.ts';
import { Finish } from './finish.ts';
import { hedgeHeart, hedgePiece, stoneMaterial } from './hedge.ts';
import { surroundings } from './kit.ts';
import { driftClouds, lightLand, lightsOut, sunnier } from './light.ts';
import { FineGrain, type GrassOptions, Meadow } from './land.ts';
import { leafSpray } from './leaves.ts';
import { foliage, sway, Woods } from './woods.ts';

export { Studio } from './studio.ts';

export class Fine {
  readonly grain = new FineGrain();
  /** Goes in the backdrop. */
  readonly clouds = new Clouds(this.grain.noise);
  private readonly finish = new Finish();
  private meadow: Meadow | null = null;
  woods: Woods | null = null;
  private readonly hedgeLeaves = leafSpray(9);
  private bike: FineCyclist | null = null;
  /** What paint and metal reflect. */
  private around: THREE.Texture | null = null;
  /** Pools of light on the road under the ghosts, by colour. */
  private readonly pools = new Map<string, THREE.MeshBasicMaterial>();
  private readonly poolGeo = new THREE.CircleGeometry(1.7, 32).rotateX(-Math.PI / 2);
  private poolMap: THREE.Texture | null = null;
  private blown = 0;
  private lastT = 0;

  /** Trees in place of the other levels' (their standing places, and the world's planted ones). */
  plant(spots: TreeSpot[], landmarks: Landmark[], g: Ground): Woods {
    return (this.woods = new Woods(spots, landmarks, g));
  }

  grass(o: Omit<GrassOptions, 'noise'>): THREE.Object3D {
    this.meadow = new Meadow({ ...o, noise: this.grain.noise });
    return this.meadow.group;
  }

  readonly boundaries: FineBoundaries = {
    hedge: (solid) => {
      const mat = foliage(this.hedgeLeaves, { key: 'hedge', still: true });
      return [
        { geo: hedgePiece(), mat },
        { geo: hedgeHeart(solid), mat, shadow: true },
      ];
    },
    wall: () => stoneMaterial(this.grain.noise),
  };

  buildings(root: THREE.Object3D): void {
    dress(root, this.grain.noise);
  }

  hills(m: THREE.Mesh): void {
    dressHills(m.material as THREE.Material, this.grain.noise);
  }

  /** Signs and name labels count as things in the scene, so what's behind them isn't shaded through them. */
  labels(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Sprite)) return;
      o.material.depthWrite = true;
      o.material.alphaTest = 0.4;
    });
  }

  /** The rider and their bike (the last one is the caller's to dispose of). */
  rider(look: RiderLook): FineCyclist {
    this.bike = new FineCyclist(look);
    this.bike.reflect(this.around);
    return this.bike;
  }

  /** The look as this level lights it. */
  readonly light = sunnier;

  sky(l: SkyLook, sun: THREE.Vector3): void {
    lightLand(l, sun, this.grain.noise);
    this.finish.sky(l, sun);
    this.clouds.look(l, sun);
    this.grain.wet.value = l.rain;
    glass.uSkyAt.value.set(l.skyMid);
    // Lamps are lit as the sun gets low, and a few under heavy cloud.
    glass.uLamps.value = Math.max(0.55 * l.rain, 1.5 * Math.max(0, Math.min(1, (16 - l.sunElevDeg) / 10)));
    this.grain.sky.value.set(l.skyMid).lerp(new THREE.Color(l.horizon), 0.6);
    const old = this.around;
    this.around = surroundings(l, sun);
    this.bike?.reflect(this.around);
    old?.dispose();
  }

  /** Once a frame, before drawing. */
  update(cam: THREE.Vector3, t: number, wind: number): void {
    sway.uSwayT.value = t;
    sway.uSway.value = wind;
    this.woods?.see(cam.x, cam.z);
    this.meadow?.update(cam.x, cam.z);
    // Added up as it goes: a change of wind then changes how fast the clouds move, not where they are.
    this.blown += Math.max(0, t - this.lastT) * Math.min(1.5, wind);
    this.lastT = t;
    this.clouds.update(cam, this.blown);
    driftClouds(this.blown);
  }

  /** Make a ghost rider shine, and light up the road under it. */
  shine(ghost: THREE.Object3D, colour: string): void {
    ghost.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!(m instanceof THREE.MeshLambertMaterial)) return;
      m.color.set(colour).multiplyScalar(0.5);
      m.emissive.set(colour);
      m.emissiveIntensity = 1.7;
      m.toneMapped = false;
      m.opacity = 0.82;
      m.depthWrite = true;
    });
    let mat = this.pools.get(colour);
    if (!mat) {
      this.poolMap ??= softDisc();
      mat = new THREE.MeshBasicMaterial({ color: colour, map: this.poolMap, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      this.pools.set(colour, mat);
    }
    const pool = new THREE.Mesh(this.poolGeo, mat);
    pool.position.y = 0.03;
    ghost.add(pool);
  }

  /** What's drawn between these two ends up on screen by way of the finishing touches. */
  begin(r: THREE.WebGLRenderer): void {
    this.finish.begin(r);
  }
  end(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera): void {
    this.finish.end(r, cam);
  }

  dispose(): void {
    lightsOut(this.grain.noise);
    this.woods?.dispose();
    this.meadow?.dispose();
    this.clouds.dispose();
    this.finish.dispose();
    this.hedgeLeaves.dispose();
    this.poolGeo.dispose();
    this.poolMap?.dispose();
    this.around?.dispose();
    for (const m of this.pools.values()) m.dispose();
  }
}

function softDisc(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.4)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
}
