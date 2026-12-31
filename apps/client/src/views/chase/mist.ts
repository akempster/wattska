/**
 * Mist over the parts of the world that haven't been explored. It belongs to
 * places, not to distance: explored country is clear as far as the weather
 * allows, and the mist rolls back as you ride into it.
 *
 * three.js's own fog is extended to look up where each point stands in the
 * explored grid, so every material that takes fog takes mist too.
 */
import * as THREE from 'three';
import type { ExploredGrid, World } from '@wattska/core';
import { shadowUniforms } from './shadows.ts';

/** Mist is thin closer than this (m) and full from here on. */
const NEAR_M = 50;
const FULL_M = 260;
/** Never quite solid, so the land still shows as shapes. */
const THICK = 0.96;

const uniforms = {
  uMistMap: { value: null as THREE.Texture | null },
  /** x, z of the grid's corner, and one over its width and depth. */
  uMistBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  uMistOn: { value: 0 },
};

/** What the fine level adds to every material (empty for the others). */
export const moreUniforms: Record<string, THREE.IUniform> = {};

/** Give a material's shader the mist's values, and the shadows'. Needed only where a material sets its own onBeforeCompile. */
export function addMist(sh: { uniforms: Record<string, THREE.IUniform> }): void {
  Object.assign(sh.uniforms, uniforms, shadowUniforms, moreUniforms);
}
THREE.Material.prototype.onBeforeCompile = addMist;

const C = THREE.ShaderChunk;
C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec2 vMistAt;');
C.fog_vertex = C.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvMistAt = ( cameraPosition + mvPosition.xyz * mat3( viewMatrix ) ).xz;');
C.fog_pars_fragment = C.fog_pars_fragment.replace(
  'varying float vFogDepth;',
  'varying float vFogDepth;\n\tvarying vec2 vMistAt;\n\tuniform sampler2D uMistMap;\n\tuniform vec4 uMistBox;\n\tuniform float uMistOn;',
);
C.fog_fragment = C.fog_fragment.replace(
  'gl_FragColor.rgb = mix(',
  `if ( uMistOn > 0.0 ) {
		float seen = texture2D( uMistMap, ( vMistAt - uMistBox.xy ) * uMistBox.zw ).r;
		float mist = ${THICK.toFixed(2)} * ( 1.0 - seen ) * smoothstep( ${NEAR_M.toFixed(1)}, ${FULL_M.toFixed(1)}, vFogDepth );
		// Paler and greyer than the haze, so it doesn't pass for weather.
		vec3 pale = mix( fogColor, vec3( dot( fogColor, vec3( 0.3, 0.5, 0.2 ) ) ), 0.6 ) * 1.1 + 0.04;
		gl_FragColor.rgb = mix( gl_FragColor.rgb, pale, mist );
		fogFactor *= 1.0 - mist;
	}
	gl_FragColor.rgb = mix(`,
);

/** The mist bank on the horizon: how many directions it's worked out in, and how thick it is at these heights (degrees). */
const WAYS = 72;
const ROWS = [
  { deg: -4, thick: 1 },
  { deg: 1.5, thick: 1 },
  { deg: 4, thick: 0.75 },
  { deg: 8, thick: 0.25 },
  { deg: 13, thick: 0 },
];
/** Look this far out in each direction for unexplored country (m). */
const LOOK_M = [250, 500, 900, 1400];
const BANK_R = 5000;

export class Mist {
  /** Goes in the backdrop, in front of the far hills, so the mist stands up from the ground instead of stopping at the skyline. */
  readonly bank: THREE.Mesh;
  private readonly thick = new Float32Array(WAYS).fill(1);
  private readonly grid: ExploredGrid;
  private readonly map: THREE.DataTexture;
  private version = -1;

  constructor(grid: ExploredGrid) {
    this.grid = grid;
    this.map = new THREE.DataTexture(grid.cells, grid.w, grid.h, THREE.RedFormat, THREE.UnsignedByteType);
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    this.map.unpackAlignment = 1;
    uniforms.uMistMap.value = this.map;
    uniforms.uMistBox.value.set(grid.x0, grid.z0, 1 / (grid.w * grid.cellM), 1 / (grid.h * grid.cellM));
    uniforms.uMistOn.value = 1;
    const geo = new THREE.BufferGeometry();
    const pos: number[] = [];
    const idx: number[] = [];
    for (const r of ROWS)
      for (let k = 0; k <= WAYS; k++) {
        const a = (k / WAYS) * Math.PI * 2;
        pos.push(Math.cos(a) * BANK_R, Math.tan((r.deg * Math.PI) / 180) * BANK_R, Math.sin(a) * BANK_R);
      }
    for (let j = 0; j + 1 < ROWS.length; j++)
      for (let k = 0; k < WAYS; k++) {
        const a = j * (WAYS + 1) + k;
        idx.push(a, a + 1, a + WAYS + 1, a + 1, a + WAYS + 2, a + WAYS + 1);
      }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array((WAYS + 1) * ROWS.length * 4).fill(1), 4));
    geo.setIndex(idx);
    this.bank = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
    this.bank.frustumCulled = false;
    this.bank.renderOrder = 10;
  }

  /** Once a frame: the bank round the camera, in the haze's colour made paler (as in the shader). */
  update(at: THREE.Vector3, haze: THREE.Color, dt: number): void {
    this.bank.position.copy(at);
    const c = haze.getRGB({ r: 0, g: 0, b: 0 } as THREE.RGB, THREE.SRGBColorSpace);
    const grey = c.r * 0.3 + c.g * 0.5 + c.b * 0.2;
    const pale = (v: number) => Math.min(1, (v * 0.4 + grey * 0.6) * 1.1 + 0.04);
    (this.bank.material as THREE.MeshBasicMaterial).color.setRGB(pale(c.r), pale(c.g), pale(c.b), THREE.SRGBColorSpace);
    const ease = 1 - Math.exp(-dt * 1.5);
    for (let k = 0; k < WAYS; k++) {
      const a = (k / WAYS) * Math.PI * 2;
      let hid = 0;
      for (const m of LOOK_M) hid += 1 - this.grid.seen(at.x + Math.cos(a) * m, at.z + Math.sin(a) * m);
      this.thick[k]! += (hid / LOOK_M.length - this.thick[k]!) * ease;
    }
    const col = this.bank.geometry.getAttribute('color') as THREE.BufferAttribute;
    ROWS.forEach((r, j) => {
      for (let k = 0; k <= WAYS; k++) col.setW(j * (WAYS + 1) + k, r.thick * this.thick[k % WAYS]! * THICK);
    });
    col.needsUpdate = true;
  }

  /** Clear along the ride as far as distance d. */
  rideTo(d: number, at: (d: number) => { x: number; z: number }): void {
    this.grid.rideTo(d, at);
    if (this.version === this.grid.version) return;
    this.version = this.grid.version;
    this.map.needsUpdate = true;
  }

  /** A course just ridden all the way round for the first time: its whole area clears. */
  courseDone(world: World, id: string): void {
    this.grid.clearCourse(world, id);
    this.version = this.grid.version;
    this.map.needsUpdate = true;
  }

  dispose(): void {
    if (uniforms.uMistMap.value === this.map) {
      uniforms.uMistMap.value = null;
      uniforms.uMistOn.value = 0;
    }
    this.map.dispose();
    this.bank.geometry.dispose();
    (this.bank.material as THREE.Material).dispose();
  }
}
