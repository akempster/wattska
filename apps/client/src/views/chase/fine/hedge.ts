/** The fine level's hedges, thick with leaves, and dry-stone walls with their stones showing. */
import * as THREE from 'three';
import { addMist } from '../mist.ts';
import { xorshift } from '../random.ts';
import { BARK_V } from './leaves.ts';
import { Shape } from './trees.ts';

/** A piece is about this long, high and wide before it's stretched to fit (m). */
const LONG = 10;

/** One piece of hedge, 1 × 1 × 1, to be stretched. */
export function hedgePiece(): THREE.BufferGeometry {
  const rand = xorshift(19);
  const s = new Shape();
  const c = new THREE.Color('#ffffff');
  const H = 1.35;
  const W = 1.1;
  for (let i = 0; i < 380; i++) {
    // Round the outside of a rounded box: up one side, over the top, down the other.
    const x = rand() * LONG;
    const t = rand();
    const a = Math.PI * (t * 1.1 - 0.05);
    const lump = 0.9 + 0.14 * Math.sin(x * 1.9) + 0.1 * Math.sin(x * 4.3 + 1);
    const out = new THREE.Vector3(0, Math.max(-0.2, Math.sin(a)), Math.cos(a)).normalize();
    const y = Math.max(0.16, Math.sin(a) > 0.35 ? H * lump * (0.62 + 0.38 * Math.sin(a)) - 0.12 : rand() * H * 0.75);
    const at = new THREE.Vector3(x, y, Math.sign(Math.cos(a)) * W * 0.42 * Math.min(1, Math.abs(Math.cos(a)) * 1.6));
    const face = out.clone().add(new THREE.Vector3((rand() - 0.5) * 0.9, (rand() - 0.5) * 0.7, (rand() - 0.5) * 0.7)).normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(face);
    if (u.lengthSq() < 0.01) u.set(1, 0, 0);
    u.normalize().applyAxisAngle(face, rand() * 6.28);
    const v = face.clone().cross(u);
    const size = 0.58 + rand() * 0.34;
    const light = 1.7 + rand() * 0.9;
    s.card(at, u, v, size, size, () => out, c, (p) => light * (0.42 + 0.62 * Math.min(1, Math.max(0, p.y / H))));
  }
  return s.build().scale(1 / LONG, 1 / H, 1 / W);
}

/** Solid inside, so there's no daylight through a hedge, and it blocks the sun. */
export function hedgeHeart(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  // One point in the picture: the thick of the leaves.
  const n = geo.getAttribute('position').count;
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: n * 2 }, (_, i) => (i % 2 ? BARK_V + (1 - BARK_V) * 0.5 : 0.5)), 2));
  geo.scale(1, 0.74, 0.62);
  const c = geo.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < n; i++) c.setXYZ(i, c.getX(i) * 0.6, c.getY(i) * 0.6, c.getZ(i) * 0.6);
  return geo;
}

/** Stones in rows, each its own shade, dark between; for walls whose shape is 1 × 1 × 1 and stretched. */
export function stoneMaterial(noise: THREE.Texture): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  m.customProgramCacheKey = () => 'fine-stone';
  m.onBeforeCompile = (sh) => {
    addMist(sh);
    sh.uniforms.uNoise = { value: noise };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', `#include <begin_vertex>\n\tvAt = position * vec3( ${LONG.toFixed(1)}, 1.0, 0.6 );`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uNoise;\nvarying vec3 vAt;').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
	{
		// Flat stones: wider than they're high.
		vec2 at = vec2( vAt.x * 0.55 + vAt.z * 0.55, vAt.y + vAt.z * 0.8 );
		vec4 s = texture2D( uNoise, at / 9.5 );
		float moss = smoothstep( 0.52, 0.7, texture2D( uNoise, vMistAt / 6.0 ).r );
		diffuseColor.rgb *= ( 0.6 + 0.75 * s.g ) * mix( 0.32, 1.0, smoothstep( 0.03, 0.3, s.b ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.72, 0.9, 0.42 ), moss * 0.7 );
	}`,
    );
  };
  return m;
}
