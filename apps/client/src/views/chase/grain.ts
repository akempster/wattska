/**
 * Fine grain on the ground close to the camera: specks in the tarmac and a soft mottle in the
 * grass, so the ground is seen to move. One small noise texture, looked up by where in the
 * world each point is, fading out with distance. The levels that don't afford it skip the lookup.
 */
import * as THREE from 'three';
import { addMist } from './mist.ts';
import { xorshift } from './random.ts';

const SIZE = 128;

/** Noise that repeats without a seam. Red: soft blotches (grass). Green: hard specks (tarmac). Both average a half. */
export function grainData(seed = 11): Uint8Array {
  const rand = xorshift(seed);
  const layer = (n: number) => {
    const g = Float32Array.from({ length: n * n }, () => rand());
    const smooth = (t: number) => t * t * (3 - 2 * t);
    return (x: number, y: number) => {
      const u = (x / SIZE) * n;
      const v = (y / SIZE) * n;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const fu = smooth(u - i);
      const fv = smooth(v - j);
      const at = (a: number, b: number) => g[(b % n) * n + (a % n)]!;
      return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
    };
  };
  const soft = [layer(8), layer(20), layer(50)] as const;
  const spots = layer(64);
  const px = new Uint8Array(SIZE * SIZE * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  let sum = 0;
  const speck = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < speck.length; i++) {
    const s = spots(i % SIZE, Math.floor(i / SIZE));
    speck[i] = 0.4 + 0.3 * rand() + (s > 0.72 ? 0.35 : s < 0.25 ? -0.3 : 0);
    sum += speck[i]!;
  }
  const mean = sum / speck.length;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const r = soft[0](x, y) * 0.4 + soft[1](x, y) * 0.35 + soft[2](x, y) * 0.25;
      px.set([byte(0.5 + (r - 0.5) * 1.8), byte(0.5 + speck[i]! - mean), 0, 255], i * 4);
    }
  return px;
}

export class Grain {
  /** Whether the ground's faces run smoothly into one another, instead of showing. */
  readonly smooth: boolean = false;
  private readonly on = { value: 0 };
  private readonly map: THREE.DataTexture;

  constructor() {
    const t = new THREE.DataTexture(grainData(), SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4; // the road is seen nearly edge on
    t.needsUpdate = true;
    this.map = t;
  }

  /** Give a ground material its grain. `vMistAt` (mist.ts) is the point's place in the world. */
  apply(mat: THREE.Material, kind: 'grass' | 'tarmac'): void {
    const look =
      kind === 'grass'
        ? `float g = texture2D( uGrain, vMistAt / 6.0 ).r * 0.55 + texture2D( uGrain, vMistAt.yx / 37.0 ).r * 0.45 - 0.5;
		diffuseColor.rgb *= 1.0 + g * 0.75 * ( 1.0 - smoothstep( 30.0, 140.0, vFogDepth ) );`
        : `float g = ( texture2D( uGrain, vMistAt / 1.7 ).g - 0.5 ) * 0.9 + ( texture2D( uGrain, vMistAt / 11.0 ).r - 0.5 ) * 0.35;
		diffuseColor.rgb *= 1.0 + g * ( 1.0 - smoothstep( 15.0, 90.0, vFogDepth ) );`;
    mat.customProgramCacheKey = () => `grain-${kind}`;
    mat.onBeforeCompile = (sh) => {
      addMist(sh);
      sh.uniforms.uGrain = { value: this.map };
      sh.uniforms.uGrainOn = this.on;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uGrain;\nuniform float uGrainOn;')
        .replace('#include <color_fragment>', `#include <color_fragment>\n\tif ( uGrainOn > 0.0 ) {\n\t\t${look}\n\t}`);
    };
  }

  show(on: boolean): void {
    this.on.value = on ? 1 : 0;
  }

  dispose(): void {
    this.map.dispose();
  }
}
