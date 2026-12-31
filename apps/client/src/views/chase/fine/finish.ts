/**
 * What the fine level does to a picture once it's drawn: soft dark in the corners where things
 * meet (from the depth of each point), and light spilling out from whatever is brighter than
 * white (the sun, the ghosts), and shafts of sunlight past whatever stands in front of the sun.
 */
import * as THREE from 'three';
import type { SkyLook } from '../sky.ts';

const VERT = 'varying vec2 vUv;\nvoid main() {\n\tvUv = uv;\n\tgl_Position = vec4( position.xy, 0.0, 1.0 );\n}';
/** Times the glow is halved in size: each step spreads it twice as wide. */
const STEPS = 6;

/** How far each point is from the camera (m), from the depth map. */
const DEPTH = `uniform sampler2D uDepth;
uniform vec2 uClip;
float away( vec2 uv ) {
	float z = texture2D( uDepth, uv ).x * 2.0 - 1.0;
	return 2.0 * uClip.x * uClip.y / ( uClip.y + uClip.x - z * ( uClip.y - uClip.x ) );
}
`;

const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string, more: Partial<THREE.ShaderMaterialParameters> = {}) =>
  new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: `varying vec2 vUv;\n${fragmentShader}`, depthTest: false, depthWrite: false, toneMapped: false, ...more });

const plain = (w: number, h: number, type: THREE.TextureDataType = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: false });

export class Finish {
  private target: THREE.WebGLRenderTarget | null = null;
  private ao: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private glow: THREE.WebGLRenderTarget[] = [];
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly depthU = { uDepth: { value: null as THREE.Texture | null }, uClip: { value: new THREE.Vector2(0.3, 6000) } };

  private readonly corners = pass(
    { ...this.depthU, uView: { value: new THREE.Vector2() }, uPx: { value: new THREE.Vector2() } },
    `${DEPTH}
uniform vec2 uView, uPx;
vec3 place( vec2 uv ) {
	float d = away( uv );
	return vec3( ( uv * 2.0 - 1.0 ) * uView * d, - d );
}
void main() {
	vec3 p = place( vUv );
	float far = - p.z;
	if ( far > 150.0 ) { gl_FragColor = vec4( 1.0 ); return; }
	// The way the surface faces, from its neighbours (whichever side is nearer in depth).
	vec3 r = place( vUv + vec2( uPx.x, 0.0 ) ) - p, l = p - place( vUv - vec2( uPx.x, 0.0 ) );
	vec3 u = place( vUv + vec2( 0.0, uPx.y ) ) - p, d = p - place( vUv - vec2( 0.0, uPx.y ) );
	vec3 n = normalize( cross( abs( r.z ) < abs( l.z ) ? r : l, abs( u.z ) < abs( d.z ) ? u : d ) );
	float reach = 0.55 + far * 0.02;
	float wide = min( reach / far / uView.y * 0.5, 0.14 );
	float turn = 6.28318 * fract( 52.9829 * fract( dot( gl_FragCoord.xy, vec2( 0.06711, 0.00584 ) ) ) );
	float dark = 0.0;
	for ( int i = 0; i < 14; i ++ ) {
		float k = ( float( i ) + 0.5 ) / 14.0;
		float a = turn + float( i ) * 2.39996;
		vec3 v = place( vUv + vec2( cos( a ) * uView.y / uView.x, sin( a ) ) * wide * sqrt( k ) ) - p;
		float len = length( v );
		dark += max( 0.0, dot( v / len, n ) - 0.12 ) * ( 1.0 - smoothstep( reach * 0.6, reach * 1.6, len ) );
	}
	float lit = clamp( 1.0 - dark / 14.0 * 2.3, 0.0, 1.0 );
	gl_FragColor = vec4( mix( lit, 1.0, smoothstep( 70.0, 150.0, far ) ) );
}`,
  );
  private readonly smooth = pass(
    { ...this.depthU, uMap: { value: null }, uStep: { value: new THREE.Vector2() } },
    `${DEPTH}
uniform sampler2D uMap;
uniform vec2 uStep;
void main() {
	float d = away( vUv );
	float sum = 0.0, n = 0.0;
	for ( int i = -3; i <= 3; i ++ ) {
		vec2 at = vUv + uStep * float( i );
		float w = exp( - abs( away( at ) - d ) / ( 0.03 * d + 0.05 ) ) * exp( - float( i * i ) * 0.12 );
		sum += texture2D( uMap, at ).r * w;
		n += w;
	}
	gl_FragColor = vec4( sum / n );
}`,
  );
  private readonly bright = pass(
    { uMap: { value: null }, uPx: { value: new THREE.Vector2() } },
    `uniform sampler2D uMap;
uniform vec2 uPx;
vec3 over( vec2 o ) {
	vec3 c = min( texture2D( uMap, vUv + o * uPx ).rgb, vec3( 3.0 ) );
	float top = max( c.r, max( c.g, c.b ) );
	return c * smoothstep( 0.98, 1.25, top );
}
void main() {
	gl_FragColor = vec4( ( over( vec2( -1.0 ) ) + over( vec2( 1.0 ) ) + over( vec2( 1.0, -1.0 ) ) + over( vec2( -1.0, 1.0 ) ) ) * 0.25, 1.0 );
}`,
  );
  private readonly halve = pass(
    { uMap: { value: null }, uPx: { value: new THREE.Vector2() } },
    `uniform sampler2D uMap;
uniform vec2 uPx;
void main() {
	vec3 c = texture2D( uMap, vUv ).rgb * 4.0;
	for ( int i = 0; i < 4; i ++ ) c += texture2D( uMap, vUv + uPx * vec2( i % 2 == 0 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0 ) ).rgb;
	gl_FragColor = vec4( c / 8.0, 1.0 );
}`,
  );
  /** Back up again, adding each size of glow to the next one up. */
  private readonly spread = pass(
    { uMap: { value: null }, uPx: { value: new THREE.Vector2() } },
    `uniform sampler2D uMap;
uniform vec2 uPx;
void main() {
	vec3 c = vec3( 0.0 );
	for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) c += texture2D( uMap, vUv + uPx * vec2( x, y ) ).rgb * float( ( 2 - abs( x ) ) * ( 2 - abs( y ) ) );
	gl_FragColor = vec4( c / 16.0 * 0.8, 1.0 );
}`,
    { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, transparent: true },
  );
  /** How much bright sky lies between each point and the sun, on the screen. */
  private readonly rays = pass(
    { uDepth: this.depthU.uDepth, uMap: { value: null }, uSun: { value: new THREE.Vector2() }, uWide: { value: 1 } },
    `uniform sampler2D uDepth, uMap;
uniform vec2 uSun;
uniform float uWide;
void main() {
	vec2 way = ( uSun - vUv ) * 0.92;
	float k = fract( 52.9829 * fract( dot( gl_FragCoord.xy, vec2( 0.06711, 0.00584 ) ) ) );
	float sum = 0.0;
	for ( int i = 0; i < 28; i ++ ) {
		vec2 at = vUv + way * ( ( float( i ) + k ) / 28.0 );
		if ( at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0 ) continue;
		float open = step( 0.99999, texture2D( uDepth, at ).x );
		vec3 c = texture2D( uMap, at ).rgb;
		vec2 off = ( at - uSun ) * vec2( uWide, 1.0 );
		sum += open * smoothstep( 0.45, 0.95, dot( c, vec3( 0.4, 0.4, 0.2 ) ) ) * exp( - dot( off, off ) * 9.0 );
	}
	vec2 off = ( vUv - uSun ) * vec2( uWide, 1.0 );
	gl_FragColor = vec4( sum / 28.0 * exp( - length( off ) * 1.3 ) );
}`,
  );
  /** Along the shafts, to join up the steps they were looked for in. */
  private readonly even = pass(
    { uMap: { value: null }, uSun: { value: new THREE.Vector2() } },
    `uniform sampler2D uMap;
uniform vec2 uSun;
void main() {
	vec2 way = ( uSun - vUv ) * 0.92 / 28.0;
	float sum = 0.0;
	for ( int i = -4; i <= 4; i ++ ) sum += texture2D( uMap, vUv + way * float( i ) * 0.5 ).r;
	gl_FragColor = vec4( sum / 9.0 );
}`,
  );
  private shafts: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  /** Towards the sun, and how strong its shafts can be. */
  private readonly sun = new THREE.Vector3(0, 1, 0);
  private shine = 0;
  private readonly colour = new THREE.Color();
  private readonly at = new THREE.Vector3();

  private readonly last = pass(
    { uMap: { value: null }, uAo: { value: null }, uGlow: { value: null }, uShafts: { value: null }, uShaft: { value: new THREE.Color(0) } },
    `uniform sampler2D uMap, uAo, uGlow, uShafts;
uniform vec3 uShaft;
void main() {
	vec3 c = texture2D( uMap, vUv ).rgb;
	c *= mix( 1.0, texture2D( uAo, vUv ).r, 0.8 );
	c += texture2D( uGlow, vUv ).rgb * 0.34;
	if ( uShaft.r > 0.0 ) {
		// Over what's dark, more than over a sky that's bright already.
		vec3 room = 1.0 - min( c, 1.0 );
		c += uShaft * texture2D( uShafts, vUv ).r * room * ( 0.35 + 0.65 * room );
	}
	// A little more depth to the colours, and the corners of the picture a shade darker.
	float grey = dot( c, vec3( 0.3, 0.55, 0.15 ) );
	c = mix( vec3( grey ), c, 1.06 );
	c = mix( c, c * c * ( 3.0 - 2.0 * min( c, 1.0 ) ), 0.16 );
	vec2 e = vUv - 0.5;
	c *= 1.0 - dot( e, e ) * 0.28;
	// Finer than a step of colour: skies don't band.
	c += ( fract( 52.9829 * fract( dot( gl_FragCoord.xy, vec2( 0.06711, 0.00584 ) ) ) ) - 0.5 ) / 255.0;
	gl_FragColor = vec4( c, 1.0 );
}`,
  );

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(g, this.last);
    this.quad.frustumCulled = false;
  }

  /** What follows is drawn off screen, until `end`. */
  begin(r: THREE.WebGLRenderer): void {
    const { width: w, height: h } = r.domElement;
    if (this.target?.width !== w || this.target.height !== h) {
      this.free();
      const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      const t = (this.target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth }));
      // Drawn as if to the screen: three.js then maps the tones and mixes the haze exactly as the
      // other levels do. It asks this flag, meant for headsets, and nothing else about them.
      (t as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
      t.texture.colorSpace = THREE.SRGBColorSpace;
      const hw = Math.ceil(w / 2);
      const hh = Math.ceil(h / 2);
      this.ao = [plain(hw, hh, THREE.UnsignedByteType), plain(hw, hh, THREE.UnsignedByteType)];
      const qw = Math.ceil(w / 3);
      const qh = Math.ceil(h / 3);
      this.shafts = [plain(qw, qh), plain(qw, qh)];
      this.glow = Array.from({ length: STEPS }, (_, i) => plain(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    }
    r.setRenderTarget(this.target);
  }

  end(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera): void {
    const t = this.target!;
    const [a, b] = this.ao!;
    this.depthU.uDepth.value = t.depthTexture;
    this.depthU.uClip.value.set(cam.near, cam.far);
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    this.corners.uniforms.uView!.value.set(tan * cam.aspect, tan);
    this.corners.uniforms.uPx!.value.set(1 / a.width, 1 / a.height);
    this.run(r, this.corners, a);
    this.blur(r, a, b, 1 / a.width, 0);
    this.blur(r, b, a, 0, 1 / a.height);

    this.from(this.bright, t);
    this.run(r, this.bright, this.glow[0]!);
    for (let i = 1; i < STEPS; i++) {
      this.from(this.halve, this.glow[i - 1]!);
      this.run(r, this.halve, this.glow[i]!);
    }
    for (let i = STEPS - 1; i > 0; i--) {
      this.from(this.spread, this.glow[i]!);
      this.run(r, this.spread, this.glow[i - 1]!);
    }
    this.shaftsOf(r, cam, t);
    this.last.uniforms.uMap!.value = t.texture;
    this.last.uniforms.uAo!.value = a.texture;
    this.last.uniforms.uGlow!.value = this.glow[0]!.texture;
    this.run(r, this.last, null);
  }

  sky(l: SkyLook, sun: THREE.Vector3): void {
    this.sun.copy(sun);
    const c = this.colour.set(l.sunColour).lerp(new THREE.Color(l.discColour), 0.5);
    c.getRGB(c, THREE.SRGBColorSpace);
    this.shine = l.disc;
  }

  /** Only with the sun in front of the camera, coming on gently as it comes into view. */
  private shaftsOf(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, t: THREE.WebGLRenderTarget): void {
    const ahead = cam.getWorldDirection(this.at).dot(this.sun);
    const k = this.shine * THREE.MathUtils.smoothstep(ahead, 0.35, 0.75);
    (this.last.uniforms.uShaft!.value as THREE.Color).copy(this.colour).multiplyScalar(k * 1.2);
    if (k <= 0) return;
    const p = this.at.copy(cam.position).addScaledVector(this.sun, 1000).project(cam);
    const [a, b] = this.shafts!;
    const u = this.rays.uniforms;
    u.uMap!.value = t.texture;
    u.uSun!.value.set(p.x / 2 + 0.5, p.y / 2 + 0.5);
    u.uWide!.value = cam.aspect;
    this.run(r, this.rays, a);
    this.even.uniforms.uMap!.value = a.texture;
    this.even.uniforms.uSun!.value.copy(u.uSun!.value);
    this.run(r, this.even, b);
    this.last.uniforms.uShafts!.value = b.texture;
  }

  private from(m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget): void {
    m.uniforms.uMap!.value = t.texture;
    m.uniforms.uPx!.value.set(1 / t.width, 1 / t.height);
  }

  private blur(r: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x: number, y: number): void {
    this.smooth.uniforms.uMap!.value = from.texture;
    this.smooth.uniforms.uStep!.value.set(x, y);
    this.run(r, this.smooth, to);
  }

  private run(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    r.setRenderTarget(to);
    r.render(this.quad, this.cam);
  }

  private free(): void {
    this.target?.depthTexture?.dispose();
    for (const t of [this.target, ...(this.ao ?? []), ...(this.shafts ?? []), ...this.glow]) t?.dispose();
    this.target = this.ao = this.shafts = null;
    this.glow = [];
  }

  dispose(): void {
    this.free();
    this.quad.geometry.dispose();
    for (const m of [this.corners, this.smooth, this.bright, this.halve, this.spread, this.rays, this.even, this.last]) m.dispose();
  }
}
