/** The fine level's sky: clouds that drift and are lit from the sun's side, and a glow round the sun. */
import * as THREE from 'three';
import type { SkyLook } from '../sky.ts';
import { WIND_DIR } from '../turbines.ts';

/** Past the far hills and the sun, inside the camera's reach (m). */
const R = 8700;

export class Clouds {
  readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor(noise: THREE.Texture) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uNoise: { value: noise },
        uAt: { value: new THREE.Vector2() },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uLit: { value: new THREE.Color() },
        uShade: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uCover: { value: 0.4 },
        uSunny: { value: 1 },
      },
      vertexShader: `varying vec3 vWay;
void main() {
	vWay = position;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
      fragmentShader: `uniform sampler2D uNoise;
uniform vec2 uAt;
uniform vec3 uSun, uLit, uShade, uGlow;
uniform float uCover, uSunny;
varying vec3 vWay;
float heap( vec2 p ) {
	float n = texture2D( uNoise, p * 0.021 ).r * 0.56 + texture2D( uNoise, p.yx * 0.057 + 0.31 ).r * 0.27 + texture2D( uNoise, p * 0.17 + 0.63 ).r * 0.17;
	return n;
}
void main() {
	vec3 way = normalize( vWay );
	// Clouds lie on a flat ceiling, so they crowd together towards the horizon.
	vec2 p = way.xz / ( max( way.y, 0.0 ) + 0.13 ) * 3.0 + uAt;
	float edge = mix( 0.64, 0.24, uCover );
	float n = heap( p );
	float thick = smoothstep( edge, edge + 0.2, n );
	// Thicker towards the sun means less of it gets here.
	float on = heap( p + normalize( uSun.xz + 0.0001 ) * 0.7 );
	float lit = clamp( 0.62 + ( n - on ) * 3.4 - thick * 0.22, 0.0, 1.0 );
	float near = max( dot( way, uSun ), 0.0 );
	vec3 c = mix( uShade, uLit, lit );
	// Thin edges in front of the sun shine.
	c += uGlow * pow( near, 24.0 ) * ( 1.0 - thick * 0.75 ) * 0.5 * uSunny;
	float a = thick * smoothstep( 0.015, 0.16, way.y ) * 0.94;
	float glow = ( pow( near, 6.0 ) * 0.16 + pow( near, 48.0 ) * 0.3 ) * uSunny;
	gl_FragColor = vec4( mix( uGlow, c, a / max( a + glow * ( 1.0 - a ), 0.0001 ) ), a + glow * ( 1.0 - a ) );
}`,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
      toneMapped: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 24), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1; // over the sun; the hills hide it by depth
  }

  look(l: SkyLook, sun: THREE.Vector3): void {
    const u = this.dome.material.uniforms;
    // Drawn straight to the screen's own colours, like the sky behind.
    const srgb = (c: THREE.Color) => c.getRGB(c, THREE.SRGBColorSpace);
    const horizon = new THREE.Color(l.horizon);
    const mid = new THREE.Color(l.skyMid);
    u.uLit!.value = srgb(new THREE.Color('#ffffff').lerp(new THREE.Color(l.sunColour), 0.45).lerp(mid, (1 - l.disc) * 0.75));
    u.uShade!.value = srgb(mid.clone().lerp(horizon, 0.45).multiplyScalar(l.disc > 0.5 ? 0.86 : 0.72));
    u.uGlow!.value = srgb(new THREE.Color(l.discColour).lerp(new THREE.Color(l.sunColour), 0.5));
    u.uCover!.value = 0.42 + 0.58 * (1 - l.disc);
    u.uSunny!.value = l.disc;
    (u.uSun!.value as THREE.Vector3).copy(sun);
  }

  /** `blown`: how long the wind has blown, counted in seconds of a plain breeze. */
  update(at: THREE.Vector3, blown: number): void {
    this.dome.position.copy(at);
    (this.dome.material.uniforms.uAt!.value as THREE.Vector2).set(-WIND_DIR.x, -WIND_DIR.z).multiplyScalar(blown * 0.012);
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.dome.material.dispose();
  }
}
