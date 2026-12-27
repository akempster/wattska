/**
 * The fine level's ground and road surfaces, and the grass that covers the fields round the rider.
 * One set of colours for both, worked out from where in the world each point is, so the grass and
 * the ground it stands in always match.
 */
import * as THREE from 'three';
import type { Country } from '../country.ts';
import { Grain } from '../grain.ts';
import { addMist } from '../mist.ts';
import { xorshift } from '../random.ts';
import { ROAD_W } from '../roads.ts';
import { WIND_DIR } from '../turbines.ts';
import { sway } from './woods.ts';

const SIZE = 512;

/** Noise that repeats without a seam. Red: clouds of it, large to small. Green: small stones, each its own shade. Blue: the stones' height. */
function noise(seed: number): THREE.DataTexture {
  const rand = xorshift(seed);
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  const px = new Uint8Array(SIZE * SIZE * 4);
  const sum = new Float32Array(SIZE * SIZE);
  let total = 0;
  for (const [n, amp] of [[6, 0.34], [13, 0.24], [29, 0.18], [61, 0.12], [127, 0.08], [256, 0.06]] as const) {
    const g = Float32Array.from({ length: n * n }, () => rand());
    total += amp;
    for (let y = 0; y < SIZE; y++) {
      const v = (y / SIZE) * n;
      const j = Math.floor(v);
      const fv = (v - j) ** 2 * (3 - 2 * (v - j));
      for (let x = 0; x < SIZE; x++) {
        const u = (x / SIZE) * n;
        const i = Math.floor(u);
        const fu = (u - i) ** 2 * (3 - 2 * (u - i));
        const a = g[(j % n) * n + (i % n)]!;
        const b = g[(j % n) * n + ((i + 1) % n)]!;
        const c = g[((j + 1) % n) * n + (i % n)]!;
        const d = g[((j + 1) % n) * n + ((i + 1) % n)]!;
        sum[y * SIZE + x]! += amp * ((a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv);
      }
    }
  }
  const N = 64;
  const cell = SIZE / N;
  const stones = Array.from({ length: N * N }, () => ({ x: rand(), y: rand(), c: rand() }));
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      let d1 = 9;
      let d2 = 9;
      let shade = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const s = stones[wrap(cy + j, N) * N + wrap(cx + i, N)]!;
          const d = Math.hypot(cx + i + s.x - x / cell, cy + j + s.y - y / cell);
          if (d < d1) {
            d2 = d1;
            d1 = d;
            shade = s.c;
          } else if (d < d2) d2 = d;
        }
      const k = y * SIZE + x;
      const r = 0.5 + (sum[k]! / total - 0.5) * 1.9;
      px.set([Math.max(0, Math.min(255, r * 255)), shade * 255, Math.min(255, (d2 - d1) * 330), 255], k * 4);
    }
  const t = new THREE.DataTexture(px, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.needsUpdate = true;
  return t;
}

/** How a field's colour wanders: greener, drier, clover. `at` is metres in the world. */
const FIELD = `
uniform sampler2D uNoise;
vec3 fieldTint( vec2 at, vec3 c ) {
	float wide = texture2D( uNoise, at / 1900.0 ).r;
	float mid = texture2D( uNoise, at.yx / 420.0 ).r;
	float small = texture2D( uNoise, at / 61.0 ).r;
	float light = dot( c, vec3( 0.3, 0.55, 0.15 ) );
	c = mix( c, light * vec3( 1.62, 1.3, 0.52 ), smoothstep( 0.46, 0.72, wide * 0.55 + mid * 0.45 ) * 0.62 );
	c = mix( c, light * vec3( 0.62, 1.12, 0.42 ), smoothstep( 0.52, 0.74, mid * 0.4 + small * 0.6 ) * 0.5 );
	// The other levels' greens are bright, to read at a glance; grass itself is duller.
	c = mix( vec3( dot( c, vec3( 0.3, 0.55, 0.15 ) ) ) * vec3( 1.06, 1.0, 0.72 ), c, 0.62 );
	return c * ( 0.74 + 0.52 * small );
}
`;

export class FineGrain extends Grain {
  override readonly smooth = true;
  readonly noise = noise(17);
  /** How wet the road is (0 to 1). */
  readonly wet = { value: 0 };
  readonly sky = { value: new THREE.Color('#a9cbe6') };

  override apply(mat: THREE.Material, kind: 'grass' | 'tarmac'): void {
    if (kind === 'grass') (mat as THREE.MeshLambertMaterial).flatShading = false;
    mat.customProgramCacheKey = () => `fine-${kind}`;
    const bump = `
vec3 bumped( vec3 n, float h ) {
	vec3 p = - vViewPosition;
	vec3 sx = dFdx( p ), sy = dFdy( p );
	vec3 r1 = cross( sy, n ), r2 = cross( n, sx );
	float det = dot( sx, r1 );
	vec3 g = sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 );
	// Seen edge on, neighbouring pixels are far apart and say nothing of the slope between them.
	g *= min( 1.0, 0.7 * abs( det ) / max( length( g ), 1e-9 ) );
	return normalize( abs( det ) * n - g );
}
`;
    const colour =
      kind === 'grass'
        ? `diffuseColor.rgb = fieldTint( vMistAt, diffuseColor.rgb );
		float near = 1.0 - smoothstep( 40.0, 260.0, vFogDepth );
		float a = texture2D( uNoise, vMistAt / 3.1 ).r;
		float b = texture2D( uNoise, vMistAt.yx / 11.7 ).r;
		relief = ( a * 0.025 + b * 0.09 ) * near;
		// Between the blades it's dark; further off they close over it.
		diffuseColor.rgb *= mix( 0.96, 0.58 + 0.72 * a * ( 0.5 + b ), near * 0.85 );`
        : `vec4 s = texture2D( uNoise, vMistAt / 1.45 );
		float worn = texture2D( uNoise, vMistAt / 23.0 ).r;
		float patchy = texture2D( uNoise, vMistAt.yx / 7.3 ).r;
		float near = 1.0 - smoothstep( 8.0, 46.0, vFogDepth );
		// Stones in the bitumen, some paler than others, and the surface older in places.
		vec3 stone = mix( vec3( 0.1 ), vec3( 0.185, 0.18, 0.172 ), s.g * s.g );
		vec3 road = mix( vec3( 0.122, 0.121, 0.122 ), mix( vec3( 0.075 ), stone, smoothstep( 0.08, 0.5, s.b ) ), near );
		road *= 0.78 + 0.42 * worn + 0.2 * ( patchy - 0.5 );
		// Cracks run where two shades of noise meet.
		float line = abs( texture2D( uNoise, vMistAt / 13.0 ).r - texture2D( uNoise, vMistAt.yx / 17.0 + 0.37 ).r );
		road *= 1.0 - 0.5 * ( 1.0 - smoothstep( 0.0, 0.012, line ) ) * smoothstep( 0.55, 0.7, worn ) * ( 1.0 - smoothstep( 15.0, 60.0, vFogDepth ) );
		diffuseColor.rgb = road * ( 1.0 - 0.45 * uWet );
		relief = s.b * 0.0022 * near * ( 1.0 - uWet * 0.7 );`;
    mat.onBeforeCompile = (sh) => {
      addMist(sh);
      Object.assign(sh.uniforms, { uNoise: { value: this.noise }, uWet: this.wet, uSky: this.sky });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uWet;\nuniform vec3 uSky;\n${FIELD}`)
        .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>\n${bump}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n\tfloat relief = 0.0;\n\t{\n\t\t${colour}\n\t}`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n\tnormal = bumped( normal, relief );');
      if (kind === 'tarmac')
        sh.fragmentShader = sh.fragmentShader.replace(
          '#include <opaque_fragment>',
          `{
		// A sheen towards the light, and in the rain the sky in the puddles.
		vec3 v = normalize( vViewPosition );
		float edge = pow( 1.0 - max( dot( v, normalize( vNormal ) ), 0.0 ), 4.0 );
		float pool = smoothstep( 0.35, 0.85, texture2D( uNoise, vMistAt / 14.0 ).r );
		outgoingLight = mix( outgoingLight, uSky, clamp( edge * ( 0.1 + uWet * ( 0.55 + 0.6 * pool ) ) + uWet * ( 0.03 + 0.1 * pool ), 0.0, 0.8 ) );
	}
	#include <opaque_fragment>`,
        );
    };
  }

  override dispose(): void {
    super.dispose();
    this.noise.dispose();
  }
}

// -------------------------------------------------------------------- grass

const CELL = 9;
/** Fields are grassed out to here (m); close by with whole tufts, then with fewer, broader ones. */
const REACH = 112;
const CLOSE = 30;
const FAR = 62;
const TUFTS = 1300;

export interface GrassOptions {
  height(x: number, z: number): number;
  roadDist(x: number, z: number, r: number): number;
  /** Nothing grows here. */
  skip(x: number, z: number): boolean;
  moorFrom: number;
  country: Country;
  noise: THREE.Texture;
}

/** Blades from one root, each bending over; `parts` pieces to a blade. */
function tuft(blades: number, parts: number, wide: number, seed: number): THREE.BufferGeometry {
  const rand = xorshift(seed);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = i * 2.4 + rand();
    const r = 0.02 + rand() * 0.13;
    const h = 0.2 + rand() * 0.2;
    const lean = 0.05 + rand() * 0.16;
    const w = wide * (0.8 + rand() * 0.5);
    const x = Math.cos(a * 1.7) * r;
    const z = Math.sin(a * 1.7) * r;
    const first = pos.length / 3;
    for (let k = 0; k <= parts; k++) {
      const u = k / parts;
      const bx = x + Math.cos(a) * lean * u * u;
      const bz = z + Math.sin(a) * lean * u * u;
      const y = h * u * (1 - 0.18 * u);
      const half = w * (1 - u * u * 0.98);
      pos.push(bx - Math.sin(a) * half, y, bz + Math.cos(a) * half, bx + Math.sin(a) * half, y, bz - Math.cos(a) * half);
      const l = 0.4 + 0.95 * u;
      col.push(l, l, l, l, l, l);
      if (k) idx.push(first + k * 2 - 2, first + k * 2 - 1, first + k * 2, first + k * 2 - 1, first + k * 2 + 1, first + k * 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

const GREEN = new THREE.Color('#6b9f49');
const MOOR = new THREE.Color('#98894f');

export class Meadow {
  readonly group = new THREE.Group();
  private readonly o: GrassOptions;
  private readonly cells = new Map<string, { mesh: THREE.InstancedMesh | null; x: number; z: number }>();
  private readonly close = tuft(8, 3, 0.011, 3);
  private readonly broad = tuft(6, 1, 0.026, 5);
  private readonly broadest = tuft(5, 1, 0.05, 7);
  private readonly mat: THREE.MeshLambertMaterial;

  constructor(o: GrassOptions) {
    this.o = o;
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.mat.onBeforeCompile = (sh) => {
      addMist(sh);
      Object.assign(sh.uniforms, sway, { uNoise: { value: o.noise } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uSwayT, uSway;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
{
	vec3 at = instanceMatrix[3].xyz;
	transformed *= 1.0 - smoothstep( ${(REACH * 0.55).toFixed(1)}, ${(REACH - CELL * 0.8).toFixed(1)}, distance( at.xz, cameraPosition.xz ) + 9.0 * fract( at.x * 7.7 + at.z * 3.1 ) );
	vec2 down = vec2( ${WIND_DIR.x.toFixed(3)}, ${WIND_DIR.z.toFixed(3)} );
	float gust = sin( uSwayT * 1.7 - dot( at.xz, down ) * 0.28 ) + 0.5 * sin( uSwayT * 3.7 + at.x * 1.3 + at.z * 1.9 );
	float push = ( 0.32 + 0.3 * gust ) * uSway * position.y * position.y * 1.6;
	mat3 turn = mat3( instanceMatrix );
	transformed += ( vec3( down.x * push, 0.0, down.y * push ) * turn ) / dot( turn[ 0 ], turn[ 0 ] );
}`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${FIELD}`)
        .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb = fieldTint( vMistAt, diffuseColor.rgb );')
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\n\tvec3 nonPerturbedNormal = normal;');
    };
  }

  /** Once a frame: sow what has come near (a few squares at a time, nearest first), clear what's behind. */
  update(x: number, z: number): void {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const n = Math.ceil(REACH / CELL);
    const need: { k: string; ix: number; iz: number; d: number }[] = [];
    for (let j = -n; j <= n; j++)
      for (let i = -n; i <= n; i++) {
        const ix = cx + i;
        const iz = cz + j;
        const d = Math.hypot((ix + 0.5) * CELL - x, (iz + 0.5) * CELL - z);
        if (d > REACH) continue;
        const k = `${ix},${iz}`;
        const c = this.cells.get(k);
        if (!c) need.push({ k, ix, iz, d });
        else if (c.mesh) {
          c.mesh.geometry = d < CLOSE ? this.close : d < FAR ? this.broad : this.broadest;
          c.mesh.count = (c.mesh.userData.all as number) * (d < CLOSE ? 1 : d < FAR ? 0.72 : 0.42);
        }
      }
    // All at once the first time; after that only a few come into reach each frame.
    need.sort((a, b) => a.d - b.d);
    for (const s of this.cells.size ? need.slice(0, 3) : need) this.cells.set(s.k, this.sow(s.ix, s.iz));
    for (const [k, c] of this.cells)
      if (Math.hypot(c.x - x, c.z - z) > REACH + CELL * 2) {
        if (c.mesh) {
          this.group.remove(c.mesh);
          c.mesh.dispose();
        }
        this.cells.delete(k);
      }
  }

  private sow(ix: number, iz: number): { mesh: THREE.InstancedMesh | null; x: number; z: number } {
    const o = this.o;
    const x0 = ix * CELL;
    const z0 = iz * CELL;
    const mid = { x: x0 + CELL / 2, z: z0 + CELL / 2 };
    const rand = xorshift((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0 || 1);
    // Heights and what's there on a coarse grid, and in between by blending: it's looked up a thousand times over.
    const G = 6;
    const ys: number[] = [];
    const ok: boolean[] = [];
    for (let j = 0; j <= G; j++)
      for (let i = 0; i <= G; i++) {
        const x = x0 + (i / G) * CELL;
        const z = z0 + (j / G) * CELL;
        ys.push(o.height(x, z));
        ok.push(o.roadDist(x, z, 12) > ROAD_W / 2 + 0.5 && !o.skip(x, z));
      }
    if (!ok.some(Boolean)) return { mesh: null, ...mid };
    const m = new Float32Array(TUFTS * 16);
    const c = new Float32Array(TUFTS * 3);
    const tint = new THREE.Color();
    const green = o.country.grass(GREEN.clone(), mid.x, mid.z, ys[24]);
    let n = 0;
    for (let t = 0; t < TUFTS; t++) {
      const u = rand() * G;
      const v = rand() * G;
      const size = 0.8 + rand() * 0.75;
      const a = rand() * 6.28;
      const l = 0.85 + rand() * 0.3;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const p = j * (G + 1) + i;
      if (!ok[p] || !ok[p + 1] || !ok[p + G + 1] || !ok[p + G + 2]) continue;
      const fu = u - i;
      const fv = v - j;
      const y = (ys[p]! * (1 - fu) + ys[p + 1]! * fu) * (1 - fv) + (ys[p + G + 1]! * (1 - fu) + ys[p + G + 2]! * fu) * fv;
      const s = Math.sin(a) * size;
      const k = Math.cos(a) * size;
      // Growing square to the slope, so it takes the light as the ground does.
      const sx = ((ys[p]! - ys[p + 1]!) * G) / CELL;
      const sz = ((ys[p]! - ys[p + G + 1]!) * G) / CELL;
      const up = (size * (0.85 + l * 0.2)) / Math.hypot(sx, 1, sz);
      m.set([k, 0, -s, 0, sx * up, up, sz * up, 0, s, 0, k, 0, x0 + (u / G) * CELL, y - 0.03, z0 + (v / G) * CELL, 1], n * 16);
      tint.copy(green).lerp(MOOR, Math.max(0, Math.min(0.85, (y - o.moorFrom) / 90)));
      c.set([tint.r * l * 1.06, tint.g * l, tint.b * l], n * 3);
      n++;
    }
    if (!n) return { mesh: null, ...mid };
    const mesh = new THREE.InstancedMesh(this.close, this.mat, 1);
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(m.slice(0, n * 16), 16);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(c.slice(0, n * 3), 3);
    mesh.count = mesh.userData.all = n;
    mesh.receiveShadow = true;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(mid.x, ys[24]!, mid.z), CELL);
    this.group.add(mesh);
    return { mesh, ...mid };
  }

  dispose(): void {
    for (const c of this.cells.values()) c.mesh?.dispose();
    this.close.dispose();
    this.broad.dispose();
    this.broadest.dispose();
    this.mat.dispose();
  }
}
