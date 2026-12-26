/**
 * The sun's shadows. Two maps: a sharp one round the rider, drawn every frame, whose shadows
 * soften the further they fall from what casts them (crisp at the tyres, soft from a treetop);
 * and at the best level a wide one for the trees, hedges, animals and buildings up the road,
 * drawn again only when the rider has moved on a bit, since hardly anything in it moves.
 *
 * three.js's own shadow lookup for the sun is swapped for one that reads both, so every
 * material that takes shadows gets it (their uniforms come with the mist's: see addMist).
 */
import * as THREE from 'three';

/** Things on this layer are drawn into the wide map (they're still seen as normal). */
export const FAR_LAYER = 1;
/** Half the wide map's width, and how far ahead of the rider its middle is (m). */
const FAR_HALF = 170;
const FAR_AHEAD = 125;
/** Draw it again once its middle should have moved this far (m), or the sun this much (radians). */
const FAR_MOVE = 25;
const FAR_TURN = 0.005;
/** Its shadows fade out between these distances from the camera (m), before the map's edge. */
const FADE_FROM = 190;
const FADE_TO = 250;
/** Hills rise and fall this much within it (m). */
const FAR_DEPTH = 700;

/** Shadow edges widen by this much per metre between caster and ground, up to a limit (m, half-width). */
const SPREAD = 0.024;
const SOFTEST = 0.32;
/** Soft edges are only worked out this near the camera (m). */
const SOFT_VIEW = 28;

/** Stands in where there's no map: a shader that can read one must have one, even if it doesn't look. */
const blank = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
blank.compareFunction = THREE.LessEqualCompare;
blank.needsUpdate = true;

export const shadowUniforms = {
  uNearDepth: { value: blank },
  /** Metres to the near map's units: across, and in depth. */
  uNearScale: { value: new THREE.Vector2(1, 1) },
  uFarDepth: { value: blank },
  uFarMatrix: { value: new THREE.Matrix4() },
  uFarTexel: { value: 1 },
  uFarOn: { value: 0 },
};

function swap(chunk: 'shadowmap_pars_vertex' | 'shadowmap_vertex' | 'shadowmap_pars_fragment' | 'lights_fragment_begin', find: string, put: string): void {
  const C = THREE.ShaderChunk;
  if (!C[chunk].includes(find)) throw new Error(`three.js's ${chunk} has changed: see shadows.ts`);
  C[chunk] = C[chunk].replace(find, () => put);
}

swap(
  'shadowmap_pars_vertex',
  'uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];',
  `uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
		uniform mat4 uFarMatrix;
		/** Where this is in the wide map, and how far from the camera. */
		varying highp vec4 vFarShadow;`,
);
swap(
  'shadowmap_vertex',
  '#if NUM_DIR_LIGHT_SHADOWS > 0\n',
  `#if NUM_DIR_LIGHT_SHADOWS > 0
		vFarShadow = vec4( ( uFarMatrix * ( worldPosition + vec4( shadowWorldNormal * 0.25, 0.0 ) ) ).xyz, - mvPosition.z );
`,
);
swap(
  'shadowmap_pars_fragment',
  '\tvec2 cubeToUV( vec3 v, float texelSizeY ) {',
  `	#if NUM_DIR_LIGHT_SHADOWS > 0
		uniform highp sampler2DShadow uNearDepth;
		uniform highp sampler2DShadow uFarDepth;
		uniform vec2 uNearScale;
		uniform float uFarTexel;
		uniform float uFarOn;
		varying highp vec4 vFarShadow;

		// Points spread evenly over a disc.
		const vec2 LOOK[ 4 ] = vec2[ 4 ]( vec2( 0.354, 0.000 ), vec2( -0.452, 0.414 ), vec2( 0.069, -0.788 ), vec2( 0.569, 0.742 ) );
		const vec2 DISC[ 6 ] = vec2[ 6 ]( vec2( 0.289, 0.000 ), vec2( -0.369, 0.338 ), vec2( 0.056, -0.643 ), vec2( 0.465, 0.606 ), vec2( -0.853, -0.151 ), vec2( 0.808, -0.514 ) );

		float nearShadow( sampler2D depths, vec3 p, float texel ) {
			// Further off, soft edges are too fine to see.
			if ( vFarShadow.w > ${SOFT_VIEW.toFixed(1)} ) return texture( uNearDepth, p );
			float widest = ${SOFTEST.toFixed(3)} * uNearScale.x * ( 1.0 - smoothstep( ${(SOFT_VIEW * 0.5).toFixed(1)}, ${SOFT_VIEW.toFixed(1)}, vFarShadow.w ) );
			// How far off is whatever stands in the light?
			float sum = 0.0;
			float n = 0.0;
			for ( int i = 0; i < 4; i ++ ) {
				float d = unpackRGBAToDepth( texture2D( depths, p.xy + LOOK[ i ] * widest ) );
				if ( d < p.z ) {
					sum += d;
					n += 1.0;
				}
			}
			if ( n == 0.0 ) return texture( uNearDepth, p );
			float gap = ( p.z - sum / n ) / uNearScale.y;
			float r = clamp( gap * ${SPREAD.toFixed(4)} * uNearScale.x, texel, max( texel, widest ) );
			// Turned by a different amount at each pixel, so the edge is a fine grain and not bands.
			float turn = 6.28318 * fract( 52.9829 * fract( dot( gl_FragCoord.xy, vec2( 0.06711, 0.00584 ) ) ) );
			mat2 m = mat2( cos( turn ), sin( turn ), - sin( turn ), cos( turn ) ) * r;
			float lit = 0.0;
			for ( int i = 0; i < 6; i ++ ) lit += texture( uNearDepth, vec3( p.xy + m * DISC[ i ], p.z ) );
			return lit / 6.0;
		}

		float sunShadow( sampler2D depths, vec2 size, float intensity, float bias, vec4 coord ) {
			vec3 p = coord.xyz / coord.w;
			p.z += bias;
			vec2 e = abs( p.xy - 0.5 ) * 2.0;
			// The near map gives way to the wide one towards its edge.
			float near = p.z > 1.0 ? 0.0 : 1.0 - smoothstep( 0.84, 0.97, max( e.x, e.y ) );
			float lit = 1.0;
			if ( near < 1.0 && uFarOn > 0.0 && vFarShadow.w < ${FADE_TO.toFixed(1)} ) {
				vec3 f = vFarShadow.xyz;
				vec2 fe = abs( f.xy - 0.5 ) * 2.0;
				float there = ( 1.0 - smoothstep( 0.9, 0.98, max( fe.x, fe.y ) ) ) * ( 1.0 - smoothstep( ${FADE_FROM.toFixed(1)}, ${FADE_TO.toFixed(1)}, vFarShadow.w ) );
				if ( there > 0.0 ) {
					vec2 o = vec2( 0.9, 0.35 ) * uFarTexel;
					lit = ( texture( uFarDepth, vec3( f.xy + o, f.z ) ) + texture( uFarDepth, vec3( f.xy - o, f.z ) )
						+ texture( uFarDepth, vec3( f.xy + vec2( - o.y, o.x ), f.z ) ) + texture( uFarDepth, vec3( f.xy + vec2( o.y, - o.x ), f.z ) ) ) * 0.25;
					lit = mix( 1.0, lit, there );
				}
			}
			if ( near > 0.0 ) lit = mix( lit, nearShadow( depths, p, 1.0 / size.x ), near );
			return mix( 1.0, lit, intensity );
		}
	#endif

	vec2 cubeToUV( vec3 v, float texelSizeY ) {`,
);
swap('lights_fragment_begin', 'getShadow( directionalShadowMap[ i ]', 'sunShadow( directionalShadowMap[ i ]');
swap('lights_fragment_begin', 'directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, ', 'directionalLightShadow.shadowBias, ');

/** A shadow map that can also be read with the GPU's own compare-and-blend. */
function depthTarget(size: number, format: THREE.PixelFormat): THREE.WebGLRenderTarget {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  return new THREE.WebGLRenderTarget(size, size, { format, depthTexture: depth, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
}

/** Gives the sun's own shadow a new map (0: none). `halfM` is half its box's width. */
export function nearMap(sun: THREE.DirectionalLight, size: number, halfM: number): void {
  const s = sun.shadow;
  // Another 3D view may have put its own map there since.
  if (s.map && shadowUniforms.uNearDepth.value === s.map.depthTexture) shadowUniforms.uNearDepth.value = blank;
  s.map?.depthTexture?.dispose();
  s.map?.dispose();
  s.map = null;
  if (!size) return;
  s.mapSize.set(size, size);
  s.map = depthTarget(size, THREE.RGBAFormat);
  s.camera.updateProjectionMatrix();
  shadowUniforms.uNearDepth.value = s.map.depthTexture!;
  shadowUniforms.uNearScale.value.set(1 / (2 * halfM), 1 / (s.camera.far - s.camera.near));
}

/** The indexes of the points within `r` of (x, z), of the first `count`. */
export function within(spots: readonly { x: number; z: number }[], count: number, x: number, z: number, r: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.min(count, spots.length); i++) {
    const s = spots[i]!;
    if ((s.x - x) ** 2 + (s.z - z) ** 2 < r * r) out.push(i);
  }
  return out;
}

/**
 * Stand-ins for the trees that cast their shadows: only those near enough to matter. Drawing
 * every tree in the world into the shadow map each frame cost more than all the rest of it.
 */
export class TreeShadows {
  readonly group = new THREE.Group();
  private readonly at = { x: Infinity, z: Infinity, r: 0, count: -1 };
  private readonly spots: readonly { x: number; z: number }[];
  private readonly from: Float32Array;
  private readonly meshes: THREE.InstancedMesh[];
  private readonly mat: THREE.MeshBasicMaterial;

  /** `trees`: the instanced meshes of `spots`, one instance each in the same places. `far`: for the wide map only. */
  constructor(trees: THREE.Object3D, spots: readonly { x: number; z: number }[], far: boolean) {
    this.spots = spots;
    const parts = trees.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
    this.from = parts[0]!.instanceMatrix.array as Float32Array;
    // The near ones have to be "seen" for three.js to draw their shadows, so they're drawn as nothing.
    this.mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, fog: false });
    this.meshes = parts.map((p) => {
      const m = new THREE.InstancedMesh(p.geometry, this.mat, spots.length);
      m.castShadow = !far;
      m.frustumCulled = false;
      m.count = 0;
      if (far) m.layers.set(FAR_LAYER);
      this.group.add(m);
      return m;
    });
  }

  /** Cast from the trees within `r` metres of (x, z), of the first `count` (those drawn). Picks again after `slack` metres. */
  update(x: number, z: number, r: number, count: number, slack = 0): void {
    const a = this.at;
    if (a.count === count && a.r === r && (x - a.x) ** 2 + (z - a.z) ** 2 <= slack * slack) return;
    Object.assign(a, { x, z, r, count });
    const pick = within(this.spots, count, x, z, r + slack);
    for (const m of this.meshes) {
      const to = m.instanceMatrix;
      pick.forEach((i, k) => (to.array as Float32Array).set(this.from.subarray(i * 16, i * 16 + 16), k * 16));
      m.count = pick.length;
      to.clearUpdateRanges();
      to.addUpdateRange(0, pick.length * 16);
      to.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
    this.mat.dispose();
  }
}

/** The wide map. */
export class FarShadow {
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly cam = new THREE.OrthographicCamera(-FAR_HALF, FAR_HALF, FAR_HALF, -FAR_HALF, 1, 2 * FAR_DEPTH);
  private readonly mat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, fog: false });
  private readonly at = new THREE.Vector3(Infinity, 0, 0);
  private readonly want = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly trees: Pick<TreeShadows, 'update'>;

  constructor(trees: Pick<TreeShadows, 'update'>) {
    this.trees = trees;
    this.cam.layers.set(FAR_LAYER);
  }

  /** The map's size, or 0 for none. */
  setSize(size: number): void {
    if ((this.target?.width ?? 0) !== size) {
      this.target?.dispose();
      this.target?.depthTexture?.dispose();
      this.target = size ? depthTarget(size, THREE.RGBAFormat) : null;
    }
    shadowUniforms.uFarDepth.value = this.target?.depthTexture ?? blank;
    shadowUniforms.uFarTexel.value = 1 / (size || 1);
    shadowUniforms.uFarOn.value = size ? 1 : 0;
    this.redraw();
  }

  /** Draw it again next frame (what's in it changed). */
  redraw(): void {
    this.at.x = Infinity;
  }

  /** Before drawing a frame: `pos` is the rider's place, (fx, fz) the way the view looks, `count` how many trees are drawn. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, pos: THREE.Vector3, fx: number, fz: number, sunDir: THREE.Vector3, count: number): boolean {
    if (!this.target) return false;
    const c = this.want.set(pos.x + fx * FAR_AHEAD, pos.y, pos.z + fz * FAR_AHEAD);
    if (Math.hypot(c.x - this.at.x, c.z - this.at.z) < FAR_MOVE && this.dir.angleTo(sunDir) < FAR_TURN) return false;
    this.at.copy(c);
    this.dir.copy(sunDir);
    this.trees.update(c.x, c.z, FAR_HALF * 1.5, count);
    this.cam.position.copy(c).addScaledVector(sunDir, FAR_DEPTH);
    this.cam.lookAt(c);
    this.cam.updateMatrixWorld();
    shadowUniforms.uFarMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(this.cam.projectionMatrix)
      .multiply(this.cam.matrixWorldInverse);
    const old = { target: renderer.getRenderTarget(), over: scene.overrideMaterial };
    scene.overrideMaterial = this.mat;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.cam);
    renderer.setRenderTarget(old.target);
    scene.overrideMaterial = old.over;
    return true;
  }

  dispose(): void {
    if (this.target && shadowUniforms.uFarDepth.value === this.target.depthTexture) this.setSize(0);
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = null;
    this.mat.dispose();
  }
}
