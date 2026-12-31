/**
 * The fine level's sunlight: a stronger sun against cooler, darker shade; clouds whose shadows
 * drift over the land; and haze that brightens towards the sun. (The shafts of light through the
 * trees are drawn over the finished picture: see finish.ts.)
 *
 * The other levels never load this file, so their shaders stay as they are.
 */
import * as THREE from 'three';
import { moreUniforms } from '../mist.ts';
import { mixColour, type SkyLook } from '../sky.ts';
import { WIND_DIR } from '../turbines.ts';

/** How much of the sun a cloud's shadow takes away. */
const CLOUD_DARK = 0.72;
/** How fast the shadows cross the land in a breeze (m/s). */
const CLOUD_SPEED = 7;
/** Metres to one repeat of the noise the shadows are cut from. */
const CLOUD_M = 2600;

export const sunlight = {
  uCloudMap: { value: null as THREE.Texture | null },
  /** How far the clouds have drifted (in repeats), and how dark their shadows are (0: none). */
  uCloudAt: { value: new THREE.Vector2() },
  uCloudDark: { value: 0 },
  /** Which way the sun is on the ground, the haze's colour there, and how strongly it shows. */
  uSunWay: { value: new THREE.Vector2(1, 0) },
  uHazeSun: { value: new THREE.Color() },
  uHazeGlow: { value: 0 },
};
Object.assign(moreUniforms, sunlight);

function swap(chunk: 'fog_pars_fragment' | 'fog_fragment' | 'lights_fragment_begin', find: string, put: string): void {
  const C = THREE.ShaderChunk;
  if (!C[chunk].includes(find)) throw new Error(`three.js's ${chunk} has changed: see fine/light.ts`);
  C[chunk] = C[chunk].replace(find, () => put);
}

swap(
  'fog_pars_fragment',
  'varying vec2 vMistAt;',
  `varying vec2 vMistAt;
	uniform sampler2D uCloudMap;
	uniform vec2 uCloudAt, uSunWay;
	uniform float uCloudDark, uHazeGlow;
	uniform vec3 uHazeSun;
	/** How much sun gets past the clouds here. */
	float pastClouds() {
		if ( uCloudDark <= 0.0 ) return 1.0;
		vec2 p = vMistAt / ${CLOUD_M.toFixed(1)} + uCloudAt;
		float n = texture2D( uCloudMap, p ).r * 0.7 + texture2D( uCloudMap, p.yx * 2.7 + 0.37 ).r * 0.3;
		return 1.0 - uCloudDark * smoothstep( 0.52, 0.64, n );
	}`,
);
swap(
  'lights_fragment_begin',
  'getDirectionalLightInfo( directionalLight, directLight );',
  `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef USE_FOG
		directLight.color *= pastClouds();
		#endif`,
);
swap(
  'fog_fragment',
  'mix( gl_FragColor.rgb, fogColor, fogFactor )',
  `mix( gl_FragColor.rgb, mix( fogColor, uHazeSun, uHazeGlow * pow( max( dot( normalize( vMistAt - cameraPosition.xz ), uSunWay ), 0.0 ), 5.0 ) ), fogFactor )`,
);

/** 0 with the sun well up, 1 with it on the horizon. */
const lowness = (l: SkyLook) => Math.max(0, Math.min(1, (20 - l.sunElevDeg) / 14));

/** A look as this level lights it: more from the sun and less from all round, so what's in shade reads as shade. */
export function sunnier(l: SkyLook): SkyLook {
  const clear = l.disc;
  const low = lowness(l);
  return {
    ...l,
    sunIntensity: l.sunIntensity * (1 + clear * (0.4 + 0.75 * low)),
    hemiIntensity: l.hemiIntensity * (1 - clear * (0.3 - 0.5 * low)),
    // Shade is lit by the sky overhead: the bluer half of it.
    hemiSky: mixColour(l.hemiSky, mixColour(l.skyTop, '#ffffff', 0.45), clear * (0.35 + 0.4 * low)),
  };
}

/** Set the light for a look (`sun`: towards it). */
export function lightLand(l: SkyLook, sun: THREE.Vector3, noise: THREE.Texture): void {
  sunlight.uCloudMap.value = noise;
  // Low sun gets in under the clouds.
  sunlight.uCloudDark.value = CLOUD_DARK * l.disc * (1 - 0.6 * lowness(l));
  sunlight.uSunWay.value.set(sun.x, sun.z).normalize();
  // Haze is mixed in the screen's own colours, as the sky is.
  const c = sunlight.uHazeSun.value.set(mixColour(l.discColour, l.sunColour, 0.5));
  c.getRGB(c, THREE.SRGBColorSpace);
  // The higher the sun, the less of the haze is in front of it.
  sunlight.uHazeGlow.value = l.disc * 0.6 * Math.max(0, 1 - sun.y * 1.3);
}

/** Once a frame: the clouds' shadows go with the wind. `blown` is how long it has blown, counted in seconds of a plain breeze. */
export function driftClouds(blown: number): void {
  const m = (blown * CLOUD_SPEED) / CLOUD_M;
  sunlight.uCloudAt.value.set(-WIND_DIR.x * m, -WIND_DIR.z * m);
}

/** The view that lit the land has gone: whatever is drawn next may be another level. */
export function lightsOut(noise: THREE.Texture): void {
  if (sunlight.uCloudMap.value !== noise) return; // another view has taken over
  sunlight.uCloudMap.value = null;
  sunlight.uCloudDark.value = 0;
  sunlight.uHazeGlow.value = 0;
}
