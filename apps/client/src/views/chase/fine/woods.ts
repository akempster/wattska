/**
 * The fine level's trees: each drawn in full close by, with fewer and bigger cards of leaves
 * further off, the next fading in before the last fades out so none pops. Which tree gets which is worked out
 * again every few metres.
 */
import * as THREE from 'three';
import type { Landmark } from '@wattska/core';
import type { Ground } from '../ground.ts';
import type { TreeSpot } from '../furniture.ts';
import { addMist } from '../mist.ts';
import { FAR_LAYER } from '../shadows.ts';
import { WIND_DIR } from '../turbines.ts';
import { BARK_V, leafSpray, needleSpray } from './leaves.ts';
import { broadleaf, conifer } from './trees.ts';

/** Each amount of detail is drawn out to here (m), fading over the last stretch. The least goes on for ever. */
const TO = [62, 210, 1e6] as const;
const FADE = [10, 26, 1] as const;
/** Sort the trees again after moving this far (m). */
const MOVE = 5;

interface Kind {
  shapes: THREE.BufferGeometry[];
  mat: THREE.Material[];
  at: { x: number; z: number }[];
  /** A 4×4 matrix and a colour for each tree. */
  place: number[];
  tint: number[];
  meshes: THREE.InstancedMesh[];
  shade: THREE.InstancedMesh | null;
}

/** Shared by everything that sways. */
export const sway = { uSwayT: { value: 0 }, uSway: { value: 1 } };

/** What makes a card of leaves look like leaves: see-through holes, light through them, and wind. */
export function foliage(map: THREE.Texture, o: { from?: number; fadeIn?: number; to?: number; fadeOut?: number; key: string; still?: boolean }): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.35, side: THREE.DoubleSide, alphaToCoverage: true });
  const uSway = o.still ? { value: 0 } : sway.uSway;
  const uRange = { value: new THREE.Vector4(o.from ?? -1, o.fadeIn ?? 1, o.to ?? 1e6, o.fadeOut ?? 1) };
  m.customProgramCacheKey = () => `foliage-${o.key}`;
  m.onBeforeCompile = (sh) => {
    addMist(sh);
    Object.assign(sh.uniforms, sway, { uRange, uSway });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uSwayT, uSway;\nvarying float vAway;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
#ifdef USE_INSTANCING
{
	vec3 at = instanceMatrix[3].xyz;
	vAway = distance( at.xz, cameraPosition.xz );
	float t = uSwayT;
	float gust = sin( t * 0.9 - dot( at.xz, vec2( ${WIND_DIR.x.toFixed(3)}, ${WIND_DIR.z.toFixed(3)} ) ) * 0.06 ) * 0.5 + 0.5;
	float high = max( position.y, 0.0 );
	vec3 push = vec3( ${WIND_DIR.x.toFixed(3)}, 0.0, ${WIND_DIR.z.toFixed(3)} ) * ( 0.0016 * high * high * ( 0.3 + gust ) );
	// The tips flutter, each a little out of step.
	push += 0.02 * length( position.xz ) * vec3( sin( t * 3.1 + position.y * 3.0 + at.x ), sin( t * 2.3 + position.x * 2.0 + at.z ), cos( t * 2.7 + position.z * 3.0 ) );
	transformed += push * uSway * ( 1.0 - smoothstep( 120.0, 200.0, vAway ) );
}
#endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uRange;\nvarying float vAway;')
      .replace(
        '#include <map_fragment>',
        `{
		// A scattering of pixels each, in the same order for every tree.
		float grainAt = fract( 52.9829 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711, 0.00584 ) ) ) );
		if ( smoothstep( uRange.x - uRange.y, uRange.x, vAway ) < grainAt + 0.001 && uRange.x > 0.0 ) discard;
		if ( smoothstep( uRange.z - uRange.w, uRange.z, vAway ) > grainAt ) discard;
	}
	#include <map_fragment>
	{
		// Scaled down, a leaf's edges average away to nothing: hold on to them.
		vec2 px = vMapUv * vec2( textureSize( map, 0 ) );
		float lod = max( 0.0, 0.5 * log2( max( dot( dFdx( px ), dFdx( px ) ), dot( dFdy( px ), dFdy( px ) ) ) ) );
		diffuseColor.a = min( 1.0, diffuseColor.a * ( 1.0 + lod * 0.28 ) );
	}`,
      )
      // The tint is the leaves', not the bark's.
      .replace('#include <color_fragment>', `diffuseColor.rgb *= vMapUv.y < ${BARK_V.toFixed(3)} ? dot( vColor.rgb, vec3( 0.33 ) ) * vec3( 1.1, 0.98, 0.84 ) : vColor.rgb;`)
      // Lit as the crown is, whichever side of the card shows.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\n\tvec3 nonPerturbedNormal = normal;')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
	#if NUM_DIR_LIGHTS > 0
	{
		// Sun coming through the leaves.
		vec3 l = directionalLights[ 0 ].direction;
		float through = pow( max( dot( - geometryViewDir, l ), 0.0 ), 3.0 ) * 0.5 + 0.1;
		#ifdef USE_FOG
		through *= pastClouds(); // see light.ts
		#endif
		reflectedLight.directDiffuse += directionalLights[ 0 ].color * BRDF_Lambert( material.diffuseColor * vec3( 1.15, 1.1, 0.5 ) ) * through;
	}
	#endif`,
      );
  };
  return m;
}

export class Woods {
  readonly group = new THREE.Group();
  private readonly kinds: Kind[] = [];
  private readonly maps: THREE.Texture[] = [];
  private readonly last = { x: Infinity, z: Infinity };
  private readonly shadeAt = { x: Infinity, z: Infinity };

  /** `wild`: the trees every level has. `planted`: orchards and willows from the world's landmarks. */
  constructor(wild: TreeSpot[], planted: Landmark[], g: Ground) {
    const oak = leafSpray(3);
    const needles = needleSpray(5);
    this.maps.push(oak, needles);
    const make = (map: THREE.Texture, shape: (detail: 0 | 1 | 2) => THREE.BufferGeometry): Kind => {
      const k: Kind = {
        shapes: [shape(0), shape(1), shape(2)],
        mat: [0, 1, 2].map((i) => foliage(map, { from: i ? TO[i - 1]! - FADE[i - 1]! : -1, fadeIn: i ? FADE[i - 1] : 1, to: TO[i], fadeOut: FADE[i], key: 'tree' })),
        at: [],
        place: [],
        tint: [],
        meshes: [],
        shade: null,
      };
      this.kinds.push(k);
      return k;
    };
    const broad = [
      make(oak, (d) => broadleaf({ seed: 11, foot: 2.2, top: 10.5, spread: 4.1, trunk: 0.3, leaf: '#7f9a5c', bark: '#a09a90' }, d)),
      make(oak, (d) => broadleaf({ seed: 29, foot: 2.6, top: 12, spread: 3.5, trunk: 0.26, leaf: '#92a765', bark: '#b0aba2' }, d)),
      make(oak, (d) => broadleaf({ seed: 47, foot: 1.5, top: 8.2, spread: 3.9, trunk: 0.27, leaf: '#6f8f56', bark: '#928b80' }, d)),
    ];
    const firs = [
      make(needles, (d) => conifer({ seed: 7, height: 12, foot: 1.1, spread: 2.7, trunk: 0.21, leaf: '#6b8a68', bark: '#97897a' }, d)),
      make(needles, (d) => conifer({ seed: 23, height: 10, foot: 1.9, spread: 2.5, trunk: 0.2, leaf: '#829668', bark: '#a58a72' }, d)),
    ];
    const poplars = [make(oak, (d) => broadleaf({ seed: 37, foot: 0.8, top: 12.5, spread: 2.2, upright: true, trunk: 0.24, leaf: '#8ea55c', bark: '#aaa294' }, d))];
    const pines = [make(needles, (d) => broadleaf({ seed: 53, foot: 5.6, top: 9.6, spread: 3.5, trunk: 0.25, leaf: '#7c9670', bark: '#b08a6c' }, d))];
    const wildKinds = { round: broad, fir: firs, poplar: poplars, pine: pines };
    const fruit = make(oak, (d) => broadleaf({ seed: 61, foot: 1, top: 3.9, spread: 1.7, trunk: 0.12, leaf: '#8aa562', bark: '#9a9184' }, d));
    const willow = make(oak, (d) => broadleaf({ seed: 83, foot: 1.1, top: 8.2, spread: 3.9, trunk: 0.38, leaf: '#a9b888', bark: '#958b7c' }, d));

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    const add = (k: Kind, x: number, y: number, z: number, turn: number, size: number, tall: number, c: number, copper = false) => {
      m.compose(v.set(x, y, z), q.setFromAxisAngle(up, turn), s.set(size, size * tall, size));
      k.at.push({ x, z });
      k.place.push(...m.elements);
      // Lighter and darker, yellower and bluer, never two alike.
      const light = 0.82 + ((c * 7.13) % 1) * 0.36;
      const warm = ((c * 13.7) % 1) - 0.5;
      const autumn = copper ? 1 : 0;
      k.tint.push(light * (1 + warm * 0.3 + autumn * (0.75 + warm)), light * (1 - autumn * 0.28), light * (1 - warm * 0.3 - autumn * 0.4));
    };
    for (const t of wild) {
      const list = wildKinds[t.kind];
      add(list[Math.floor(t.c * 97) % list.length]!, t.x, g.surfaceAt(t.x, t.z) - 0.1, t.z, t.c * 6.28, 0.62 + t.s * 0.38, 0.88 + ((t.c * 31) % 1) * 0.28, t.c, t.copper);
    }
    planted.forEach((l, i) => {
      if (l.kind === 'fruit-tree') add(fruit, l.x, g.surfaceAt(l.x, l.z) - 0.05, l.z, i * 1.7, l.scale, 0.94 + ((i * 0.37) % 1) * 0.16, (i * 0.618) % 1);
      else if (l.kind === 'willow') add(willow, l.x, g.surfaceAt(l.x, l.z) - 0.1, l.z, i * 2.1, l.scale, 1, (i * 0.618) % 1);
    });

    for (const k of this.kinds) {
      if (!k.at.length) continue;
      k.meshes = k.shapes.map((geo, i) => {
        const im = new THREE.InstancedMesh(geo, k.mat[i]!, k.at.length);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(k.at.length * 3), 3);
        im.frustumCulled = false;
        im.receiveShadow = i < 2;
        im.castShadow = i < 2;
        im.count = 0;
        this.group.add(im);
        return im;
      });
      // For the wide shadow map alone: the simplest shape, solid.
      const far = (k.shade = new THREE.InstancedMesh(k.shapes[2]!, k.mat[2]!, k.at.length));
      far.layers.set(FAR_LAYER);
      far.frustumCulled = false;
      far.count = 0;
      this.group.add(far);
    }
  }

  /** Once a frame. */
  see(x: number, z: number): void {
    const l = this.last;
    if ((x - l.x) ** 2 + (z - l.z) ** 2 < MOVE * MOVE) return;
    l.x = x;
    l.z = z;
    const near = [TO[0] + MOVE, TO[1] + MOVE];
    const past = [0, TO[0] - 2 * FADE[0] - MOVE, TO[1] - 2 * FADE[1] - MOVE];
    for (const k of this.kinds) {
      if (!k.meshes.length) continue;
      const counts = [0, 0, 0];
      for (let i = 0; i < k.at.length; i++) {
        const a = k.at[i]!;
        const d = Math.hypot(a.x - x, a.z - z);
        for (let lv = 0; lv < 3; lv++) {
          if (d < past[lv]! || (lv < 2 && d > near[lv]!)) continue;
          put(k, i, k.meshes[lv]!, counts[lv]!++);
        }
      }
      k.meshes.forEach((m, lv) => sent(m, counts[lv]!));
    }
  }

  /** For the wide shadow map: cast from the trees within `r` of (x, z). */
  update(x: number, z: number, r: number): void {
    const a = this.shadeAt;
    if (a.x === x && a.z === z) return;
    a.x = x;
    a.z = z;
    for (const k of this.kinds) {
      if (!k.shade) continue;
      let n = 0;
      for (let i = 0; i < k.at.length; i++) if ((k.at[i]!.x - x) ** 2 + (k.at[i]!.z - z) ** 2 < r * r) put(k, i, k.shade, n++);
      sent(k.shade, n);
    }
  }

  dispose(): void {
    for (const k of this.kinds) {
      for (const g of k.shapes) g.dispose();
      for (const m of k.mat) m.dispose();
      for (const m of [...k.meshes, k.shade]) m?.dispose();
    }
    for (const t of this.maps) t.dispose();
  }
}

function put(k: Kind, i: number, to: THREE.InstancedMesh, n: number): void {
  const m = to.instanceMatrix.array as Float32Array;
  for (let j = 0; j < 16; j++) m[n * 16 + j] = k.place[i * 16 + j]!;
  const c = to.instanceColor?.array as Float32Array | undefined;
  if (c) for (let j = 0; j < 3; j++) c[n * 3 + j] = k.tint[i * 3 + j]!;
}

function sent(m: THREE.InstancedMesh, count: number): void {
  m.count = count;
  for (const [a, size] of [[m.instanceMatrix, 16], [m.instanceColor, 3]] as const) {
    if (!a) continue;
    a.clearUpdateRanges();
    a.addUpdateRange(0, count * size);
    a.needsUpdate = true;
  }
}
