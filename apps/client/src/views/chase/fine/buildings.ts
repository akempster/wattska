/** The fine level's buildings: the same boxes and roofs, with windows, doors, tiles, planks and stone painted on in the shader. */
import * as THREE from 'three';
import { OPENINGS } from '../landmarks.ts';
import { addMist } from '../mist.ts';

/** Shared: how the glass looks. */
export const glass = {
  /** What it reflects. */
  uSkyAt: { value: new THREE.Color('#a9cbe6') },
  /** How much lamplight shows (0 by day). */
  uLamps: { value: 0 },
};

/** Coverage of a rectangle at p, with clean edges at any distance; `wide` is a pixel's size there. */
const TOOLS = `
uniform sampler2D uNoise;
uniform vec3 uSkyAt;
uniform float uLamps;
varying vec3 vAt, vFace;
varying float vWho;
float pane( vec2 p, vec2 size, vec2 wide ) {
	vec2 d = ( size - abs( p ) ) / wide + 0.5;
	return clamp( min( d.x, d.y ), 0.0, 1.0 );
}
/** How well a pattern this fine can still be seen here. */
float clear( float wide ) { return 1.0 - smoothstep( 0.25, 0.7, wide ); }
void window( vec2 p, vec2 size, vec2 wide, float who, vec3 frame, inout vec3 c, inout vec3 lamp ) {
	c *= 1.0 - 0.35 * pane( p + vec2( 0.0, size.y + 0.1 ), vec2( size.x + 0.12, 0.09 ), wide );
	c = mix( c, frame, pane( p, size + 0.09, wide ) );
	float g = pane( p, size, wide ) * ( 1.0 - max( pane( vec2( p.x, 0.0 ), vec2( 0.03 ), wide ), pane( vec2( 0.0, p.y - size.y * 0.1 ), vec2( 0.03 ), wide ) ) );
	c = mix( c, mix( vec3( 0.012, 0.016, 0.022 ), uSkyAt, 0.16 + 0.12 * p.y / size.y ), g );
	lamp += vec3( 1.0, 0.62, 0.26 ) * g * step( fract( who * 7.31 ), 0.55 ) * uLamps;
}
`;

const SETUP = `bool side = abs( vFace.y ) < 0.5;
		float u = abs( vFace.x ) > 0.5 ? vAt.z : vAt.x;
		bool end = abs( vFace.x ) > 0.5;
		vec2 at = vec2( u, vAt.y );
		vec2 wide = max( fwidth( at ), vec2( 0.0005 ) );
		float blotch = texture2D( uNoise, at / 7.0 + vWho ).r;`;

const STONE = `vec4 s = texture2D( uNoise, at * vec2( 0.6, 1.0 ) / 13.0 + vWho );
		diffuseColor.rgb *= mix( 0.95, ( 0.72 + 0.5 * s.g ) * mix( 0.5, 1.0, smoothstep( 0.02, 0.25, s.b ) ), clear( max( wide.x, wide.y ) * 4.0 ) );`;

const ROOF = (row: string) => `float slope = vAt.y * ${row};
		float wide = fwidth( slope );
		float k = floor( slope );
		float across = ( vAt.x + vAt.z ) * 3.2 + mod( k, 2.0 ) * 0.5;
		float seen = clear( max( wide, fwidth( vAt.x + vAt.z ) * 3.2 ) );
		float tile = fract( sin( k * 12.99 + floor( across ) * 78.2 ) * 437.5 );
		float under = smoothstep( 0.0, 0.3, fract( slope ) ) * ( 0.75 + 0.25 * smoothstep( 0.0, 0.12, abs( fract( across ) - 0.5 ) * 2.0 ) );
		diffuseColor.rgb *= mix( 0.92, ( 0.78 + 0.36 * tile ) * ( 0.6 + 0.45 * under ), seen );
		float moss = smoothstep( 0.5, 0.75, texture2D( uNoise, vAt.xy / 11.0 + vWho ).r );
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.75, 0.9, 0.5 ), moss * 0.6 );`;

/** By landmark kind and which of its parts (landmarks.ts kindParts). */
const DRESS: Record<string, string> = {
  'house 0': `${SETUP}
		diffuseColor.rgb *= 0.86 + 0.24 * blotch;
		if ( side ) {
			float col = end ? ( u > 0.0 ? 1.0 : -1.0 ) * 1.45 : clamp( floor( u / 2.6 + 0.5 ), -1.0, 1.0 ) * 2.6;
			float up = vAt.y > 3.05 ? 1.0 : 0.0;
			vec2 p = vec2( u - col, vAt.y - ( up > 0.5 ? 3.95 : 2.05 ) );
			bool door = ! end && vFace.z > 0.0 && abs( col ) < 0.1 && up < 0.5;
			vec3 frame = vec3( 0.72, 0.7, 0.66 );
			if ( door ) {
				vec2 d = vec2( u, vAt.y - 1.65 );
				diffuseColor.rgb = mix( diffuseColor.rgb, frame, pane( d, vec2( 0.62, 1.16 ), wide ) );
				vec3 paint = vWho < 0.33 ? vec3( 0.05, 0.12, 0.09 ) : vWho < 0.66 ? vec3( 0.05, 0.08, 0.16 ) : vec3( 0.2, 0.035, 0.03 );
				diffuseColor.rgb = mix( diffuseColor.rgb, paint, pane( d, vec2( 0.5, 1.05 ), wide ) );
			} else window( p, vec2( 0.44, 0.58 ), wide, vWho + col + up * 0.37 + ( end ? 0.21 : 0.0 ) + vFace.z * 0.13, frame, diffuseColor.rgb, lamp );
		}`,
  'house 1': ROOF('5.5'),
  'church 0': `${SETUP}
		${STONE}
		if ( side && ! end ) {
			float col = clamp( floor( u / 3.2 + 0.5 ), -2.0, 1.0 ) * 3.2;
			vec2 p = vec2( u - col, vAt.y - 3.7 );
			// Pointed at the top.
			float narrow = 1.0 - 0.95 * smoothstep( 0.7, 1.7, p.y );
			window( vec2( p.x / max( narrow, 0.05 ), p.y ), vec2( 0.5, 1.65 ), wide / vec2( max( narrow, 0.05 ), 1.0 ), 0.02, vec3( 0.42, 0.39, 0.33 ), diffuseColor.rgb, lamp );
		}`,
  'church 1': ROOF('4.0'),
  'church 2': `${SETUP}
		${STONE}
		if ( side ) window( vec2( u, vAt.y - 11.6 ), vec2( 0.55, 1.1 ), wide, 0.9, vec3( 0.42, 0.39, 0.33 ), diffuseColor.rgb, lamp );`,
  'church 3': ROOF('3.0'),
  'barn 0': `${SETUP}
		float plank = u * 4.0;
		float seen = clear( wide.x * 4.0 );
		diffuseColor.rgb *= ( 0.8 + 0.3 * blotch ) * mix( 0.95, ( 0.84 + 0.28 * fract( sin( floor( plank ) * 91.7 ) * 43.7 ) ) * ( 0.55 + 0.45 * smoothstep( 0.0, 0.12, abs( fract( plank ) - 0.5 ) * -2.0 + 1.0 ) ), seen );
		if ( side && end ) {
			vec2 d = vec2( u, vAt.y - 2.2 );
			vec3 white = vec3( 0.62, 0.6, 0.55 );
			float rim = pane( d, vec2( 1.8, 1.9 ), wide ) - pane( d, vec2( 1.62, 1.72 ), wide );
			float cross = pane( vec2( abs( d.x ) - abs( d.y ) * 0.94, 0.0 ), vec2( 0.11, 1.0 ), vec2( wide.x + wide.y ) ) * pane( d, vec2( 1.62, 1.72 ), wide );
			diffuseColor.rgb = mix( diffuseColor.rgb, white, max( rim, cross ) );
		}`,
  'barn 1': ROOF('4.0'),
  'rock 0': `float n = texture2D( uNoise, ( vAt.xz + vAt.y ) / 3.0 + vWho ).r;
		diffuseColor.rgb *= 0.7 + 0.6 * n;
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.16, 0.05 ), smoothstep( 0.5, 0.7, n ) * step( 0.3, vFace.y ) * 0.6 );`,
};

/** Dress the buildings under `root` (their meshes say which part they are). */
export function dress(root: THREE.Object3D, noise: THREE.Texture): void {
  root.traverse((o) => {
    const part = o.userData.part as string | undefined;
    // Painted on below, where that's done (the mill keeps its plain ones).
    if (part === OPENINGS && o instanceof THREE.InstancedMesh) o.visible = false;
    const look = part && DRESS[part];
    if (!look) return;
    const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial;
    m.customProgramCacheKey = () => `fine-${part}`;
    m.onBeforeCompile = (sh) => {
      addMist(sh);
      Object.assign(sh.uniforms, glass, { uNoise: { value: noise } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vAt, vFace;\nvarying float vWho;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAt = position;\n\tvFace = normal;\n\tvWho = fract( instanceMatrix[3].x * 0.1371 + instanceMatrix[3].z * 0.0713 );');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${TOOLS}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n\tvec3 lamp = vec3( 0.0 );\n\t{\n\t\t${look}\n\t}\n\ttotalEmissiveRadiance += lamp;`);
    };
    m.needsUpdate = true;
  });
}

/** The far hills: woods and bare ground in patches, instead of one flat colour. */
export function dressHills(m: THREE.Material, noise: THREE.Texture): void {
  m.customProgramCacheKey = () => 'fine-hills';
  m.onBeforeCompile = (sh) => {
    addMist(sh);
    sh.uniforms.uNoise = { value: noise };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAt = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uNoise;\nvarying vec3 vAt;').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
	{
		float round = atan( vAt.z, vAt.x );
		vec2 at = vec2( round * 6.0, vAt.y / 900.0 );
		// Gullies run down the slopes.
		float n = texture2D( uNoise, at * vec2( 0.6, 0.35 ) + vAt.y / 9000.0 ).r * 0.6 + texture2D( uNoise, at * vec2( 1.9, 0.8 ) ).r * 0.4;
		diffuseColor.rgb *= 1.0 + ( n - 0.5 ) * 0.55 * smoothstep( 0.0, 420.0, vAt.y );
	}`,
    );
  };
}
