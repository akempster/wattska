/**
 * How water looks: it reflects the sky of the moment (more the flatter you look at it), glints
 * under the sun and ripples with the wind, with surf along the beaches. One shader for the sea,
 * the river and the tarns, on top of their own colour. The reflection is worked out from the
 * sky's colours, not by drawing the scene again, so it costs little and only where there's water.
 */
import * as THREE from 'three';
import { addMist } from './mist.ts';
import { xorshift } from './random.ts';
import type { SkyLook } from './sky.ts';
import { WIND_DIR } from './turbines.ts';

const SIZE = 128;

/** The slopes of a choppy surface that repeats without a seam: x and z in red and green, 0.5 is level. */
export function rippleData(seed = 23): Uint8Array {
  const rand = xorshift(seed);
  // Waves that fit the square a whole number of times, running every way.
  const waves = Array.from({ length: 28 }, () => {
    const k = 2 + rand() * 11;
    const a = rand() * Math.PI * 2;
    const kx = Math.round(Math.cos(a) * k);
    const kz = Math.round(Math.sin(a) * k);
    return { kx, kz, ph: rand() * Math.PI * 2, amp: 1 / (Math.hypot(kx, kz) || 1) };
  });
  const sx = new Float32Array(SIZE * SIZE);
  const sz = new Float32Array(SIZE * SIZE);
  let sum = 0;
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const i = z * SIZE + x;
      for (const w of waves) {
        const c = Math.cos(((w.kx * x + w.kz * z) / SIZE) * Math.PI * 2 + w.ph) * w.amp;
        sx[i]! += c * w.kx;
        sz[i]! += c * w.kz;
      }
      sum += sx[i]! ** 2 + sz[i]! ** 2;
    }
  const scale = 0.17 / Math.sqrt(sum / (2 * SIZE * SIZE)); // room for the steepest within a byte
  const px = new Uint8Array(SIZE * SIZE * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round((0.5 + v * scale) * 255)));
  for (let i = 0; i < SIZE * SIZE; i++) px.set([byte(sx[i]!), byte(sz[i]!), 128, 255], i * 4);
  return px;
}

/** Where the ripples lie on a surface, and how far offshore each point is (m): three numbers a point. */
export const WATER_AT = 'aWater';
/** Offshore distance for water without surf. */
export const NO_SURF = 1000;

export interface WaterKind {
  colour?: string;
  vertexColors?: boolean;
  /** How rough it is (1 = open sea) and how fast its ripples run (m/s, along the second of WATER_AT's axes for a river). */
  chop: number;
  flow: number;
}

export class WaterLook {
  private readonly map: THREE.DataTexture;
  private readonly u = {
    uTime: { value: 0 },
    uWind: { value: 1 },
    uRipple: { value: null as THREE.Texture | null },
    uSkyLow: { value: new THREE.Color() },
    uSkyMid: { value: new THREE.Color() },
    uSkyTop: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uGlint: { value: new THREE.Color() },
  };

  constructor() {
    const t = new THREE.DataTexture(rippleData(), SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    this.map = t;
    this.u.uRipple.value = t;
  }

  material(k: WaterKind): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ color: k.colour ?? '#ffffff', vertexColors: k.vertexColors ?? false, side: THREE.DoubleSide });
    const uChop = { value: k.chop };
    const uFlow = { value: k.flow };
    m.onBeforeCompile = (sh) => {
      addMist(sh);
      Object.assign(sh.uniforms, this.u, { uChop, uFlow });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec3 ${WATER_AT};\nvarying vec3 vWater;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n\tvWater = ${WATER_AT};`);
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWater;
uniform float uTime, uWind, uChop, uFlow;
uniform sampler2D uRipple;
uniform vec3 uSkyLow, uSkyMid, uSkyTop, uSunDir, uGlint;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `{
		float far = length( vViewPosition );
		vec2 run = vec2( ${WIND_DIR.x.toFixed(3)}, ${WIND_DIR.z.toFixed(3)} ) * uTime * 1.1;
		vec2 stream = vec2( 0.0, uTime * uFlow );
		vec2 a = texture2D( uRipple, ( vWater.xy - run - stream ) / 13.0 ).rg - 0.5;
		vec2 b = texture2D( uRipple, ( vWater.yx + run * 0.7 - stream.yx * 0.8 ) / 47.0 ).gr - 0.5;
		// Gusts roughen some patches and leave others smoother.
		float gust = texture2D( uRipple, ( vWater.xy - run * 3.0 ) / 610.0 ).r;
		vec2 slope = ( a * 0.55 + b * 0.75 ) * uChop * uWind * ( 0.35 + 1.3 * gust ) / ( 1.0 + far / 900.0 );
		vec3 n = normalize( vec3( - slope.x, 1.0, - slope.y ) );
		vec3 v = normalize( vViewPosition ) * mat3( viewMatrix );
		vec3 r = reflect( - v, n );
		r.y = abs( r.y );
		vec3 sky = mix( mix( uSkyLow, uSkyMid, smoothstep( 0.0, 0.3, r.y ) ), uSkyTop, smoothstep( 0.25, 0.9, r.y ) );
		float mirror = 0.03 + 0.62 * pow( 1.0 - max( dot( n, v ), 0.0 ), 5.0 );
		// The water's own colour takes some of the sky's, so it's grey under cloud.
		vec3 body = mix( outgoingLight, uSkyMid * 0.3, 0.35 ) * clamp( 0.95 + 0.7 * ( slope.x + slope.y ), 0.6, 1.3 );
		outgoingLight = mix( body, sky, mirror );
		float sun = max( dot( r, uSunDir ), 0.0 );
		outgoingLight += uGlint * ( pow( sun, 380.0 ) * 1.6 + pow( sun, 28.0 ) * 0.07 );
		// Surf: lines rolling in to the beach, broken up along the shore.
		if ( vWater.z < 40.0 ) {
			float bend = texture2D( uRipple, vWater.xy / 260.0 ).r - 0.5;
			float rag = texture2D( uRipple, vWater.xy / vec2( 37.0, 19.0 ) ).g;
			float roll = fract( ( vWater.z + bend * 26.0 ) / 15.0 + uTime * 0.08 );
			// Steep in front, trailing off behind.
			float line = smoothstep( 0.0, 0.08, roll ) * ( 1.0 - smoothstep( 0.08, 0.42, roll ) ) * smoothstep( 0.3, 0.62, rag );
			float near = 1.0 - smoothstep( - 24.0, 22.0, vWater.z );
			float wash = ( 1.0 - smoothstep( - 34.0, - 22.0, vWater.z + bend * 12.0 ) ) * 0.5;
			outgoingLight = mix( outgoingLight, diffuseColor.rgb * 0.15 + uSkyLow * 0.85, clamp( line * near * 0.9 + wash, 0.0, 0.85 ) );
		}
	}
	#include <opaque_fragment>`,
        );
    };
    return m;
  }

  /** The sky it reflects. */
  sky(l: SkyLook, sunDir: THREE.Vector3): void {
    this.u.uSkyLow.value.set(l.horizon);
    this.u.uSkyMid.value.set(l.skyMid);
    this.u.uSkyTop.value.set(l.skyTop);
    this.u.uSunDir.value.copy(sunDir);
    this.u.uGlint.value.set(l.discColour).multiplyScalar(l.disc * l.sunIntensity);
  }

  update(t: number, wind: number): void {
    this.u.uTime.value = t;
    this.u.uWind.value = wind;
  }

  dispose(): void {
    this.map.dispose();
  }
}
