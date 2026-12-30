/** What the fine rider and bike are made of: paint, carbon, cloth and skin, with their pictures drawn here rather than downloaded. */
import * as THREE from 'three';
import type { RiderLook } from '@wattska/core';
import type { SkyLook } from '../sky.ts';
import { xorshift } from '../random.ts';

const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext('2d')!];
};

const texture = (cv: HTMLCanvasElement, colour = true): THREE.CanvasTexture => {
  const t = new THREE.CanvasTexture(cv);
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};

/** Black or white, whichever shows on a colour. */
export const inkOn = (c: string): string => {
  const { r, g, b } = new THREE.Color(c);
  return 0.21 * r + 0.72 * g + 0.07 * b > 0.25 ? '#14171b' : '#f4f5f6';
};

/** The sky all round, for shiny things to reflect. */
export function surroundings(l: Pick<SkyLook, 'skyTop' | 'skyMid' | 'horizon' | 'hemiGround' | 'sunColour' | 'disc'>, sun: THREE.Vector3): THREE.Texture {
  const [cv, ctx] = canvas(256, 128);
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, l.skyTop);
  g.addColorStop(0.35, l.skyMid);
  g.addColorStop(0.49, l.horizon);
  g.addColorStop(0.52, l.hemiGround);
  g.addColorStop(1, '#23262a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 128);
  // The sun, wide and soft.
  const x = (Math.atan2(sun.z, sun.x) / (2 * Math.PI) + 0.5) * 256;
  const y = (0.5 - Math.asin(Math.max(-1, Math.min(1, sun.y))) / Math.PI) * 128;
  ctx.globalAlpha = l.disc;
  for (const dx of [-256, 0, 256]) {
    const s = ctx.createRadialGradient(x + dx, y, 0, x + dx, y, 26);
    s.addColorStop(0, '#ffffff');
    s.addColorStop(0.3, l.sunColour);
    s.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, 256, 128);
  }
  const t = texture(cv);
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

/** Folds in cloth: long soft creases mostly round the body, more of them low down where it bunches. Grey: height. */
function creases(seed: number, amount: number): THREE.CanvasTexture {
  const [cv, ctx] = canvas(512, 512);
  const rnd = xorshift(seed);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);
  ctx.lineCap = 'round';
  ctx.filter = 'blur(3px)';
  for (let i = 0; i < amount; i++) {
    const x = rnd() * 512;
    // Canvas y runs down and v up: the hem is at the bottom.
    const y = 512 * (1 - rnd() ** 1.6);
    const len = 30 + rnd() * 110;
    const tilt = (rnd() - 0.5) * 0.9;
    const bow = (rnd() - 0.5) * 30;
    const light = rnd() < 0.5;
    ctx.strokeStyle = light ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 3 + rnd() * 7;
    for (const dx of [-512, 0, 512]) {
      ctx.beginPath();
      ctx.moveTo(x + dx - len / 2, y - (len * tilt) / 2);
      ctx.quadraticCurveTo(x + dx, y + bow, x + dx + len / 2, y + (len * tilt) / 2);
      ctx.stroke();
    }
  }
  return texture(cv, false);
}

/**
 * The jersey laid flat: u round the body from the front (0) by the right to the back (0.5), v from hem to collar.
 * Three pockets at the back, a zip in front, and the band if it has one.
 */
function jerseyPicture(look: RiderLook): THREE.CanvasTexture {
  const W = 1024;
  const [cv, ctx] = canvas(W, W);
  const y = (v: number) => (1 - v) * W;
  ctx.fillStyle = look.jersey;
  ctx.fillRect(0, 0, W, W);
  const ink = inkOn(look.jersey);
  const soft = (a: number) => (ink === '#f4f5f6' ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`);
  // Side panels a shade darker, down from under the arms.
  ctx.fillStyle = 'rgba(0,0,0,0.13)';
  for (const u of [0.25, 0.75]) {
    ctx.beginPath();
    ctx.moveTo((u - 0.05) * W, y(0));
    ctx.quadraticCurveTo((u - 0.015) * W, y(0.4), (u - 0.03) * W, y(0.8));
    ctx.lineTo((u + 0.03) * W, y(0.8));
    ctx.quadraticCurveTo((u + 0.015) * W, y(0.4), (u + 0.05) * W, y(0));
    ctx.fill();
  }
  if (look.trim === 'band') {
    ctx.fillStyle = look.trimColour;
    ctx.fillRect(0, y(0.78), W, 0.17 * W);
    ctx.fillStyle = soft(0.35);
    ctx.fillRect(0, y(0.785) - 2, W, 4);
    ctx.fillRect(0, y(0.605) - 2, W, 4);
  }
  // Pockets: a hem along the top, and the seams between.
  const [l, r] = [0.355 * W, 0.645 * W];
  ctx.strokeStyle = 'rgba(0,0,0,0.38)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(l, y(0.02));
  ctx.lineTo(l, y(0.31));
  ctx.quadraticCurveTo(W / 2, y(0.285), r, y(0.31));
  ctx.lineTo(r, y(0.02));
  for (const u of [0.452, 0.548]) {
    ctx.moveTo(u * W, y(0.02));
    ctx.lineTo(u * W, y(0.297));
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.moveTo(l, y(0.31));
  ctx.quadraticCurveTo(W / 2, y(0.285), r, y(0.31));
  ctx.lineTo(r, y(0.335));
  ctx.quadraticCurveTo(W / 2, y(0.31), l, y(0.335));
  ctx.fill();
  // A strip that shines in lights, and the name across the shoulders.
  ctx.fillStyle = '#d5dade';
  ctx.fillRect(0.492 * W, y(0.24), 0.016 * W, 0.075 * W);
  ctx.fillStyle = look.trim === 'band' ? inkOn(look.trimColour) : ink;
  ctx.font = '800 66px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Seen from behind, u runs from right to left.
  ctx.save();
  ctx.translate(W / 2, y(0.695));
  ctx.scale(-1, 1);
  ctx.fillText('WATTSKA', 0, 0);
  ctx.restore();
  // Seams over the shoulders, the zip, and the hem's gripper.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  for (const u of [0.003, 0.997]) ctx.fillRect(u * W - 3, 0, 6, W);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, y(0.035), W, 3);
  ctx.fillStyle = look.trim === 'sleeves' ? look.trimColour : 'rgba(0,0,0,0.25)';
  ctx.fillRect(0, y(1), W, 0.035 * W);
  return texture(cv);
}

/** Shorts, for a leg: v from hip to hem, with the gripper round the end. */
function shortsPicture(look: RiderLook): THREE.CanvasTexture {
  const [cv, ctx] = canvas(256, 512);
  ctx.fillStyle = look.shorts;
  ctx.fillRect(0, 0, 256, 512);
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  ctx.fillRect(0, 0, 256, 46);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, 46, 256, 3);
  // Seams at the sides.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  for (const u of [0.22, 0.28, 0.72, 0.78]) ctx.fillRect(u * 256 - 1, 0, 2, 512);
  return texture(cv);
}

/** The down tube: the frame's colour with the name along both sides. Laid along the tube, so it reads the right way up from each. */
function framePicture(look: RiderLook): THREE.CanvasTexture {
  const [cv, ctx] = canvas(1024, 256);
  ctx.fillStyle = look.frame;
  ctx.fillRect(0, 0, 1024, 256);
  ctx.fillStyle = inkOn(look.frame);
  ctx.font = 'italic 900 74px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [y, turn] of [
    [192, 0],
    [64, Math.PI],
  ] as const) {
    ctx.save();
    ctx.translate(520, y);
    ctx.rotate(turn);
    ctx.scale(1.35, 1);
    ctx.fillText('WATTSKA', 0, 0);
    ctx.restore();
  }
  return texture(cv);
}

/** Spokes too quick to see: a grey haze, thicker towards the hub. */
function spokeHaze(): THREE.CanvasTexture {
  const [cv, ctx] = canvas(256, 256);
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  g.addColorStop(0, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.3)');
  g.addColorStop(1, 'rgba(255,255,255,0.12)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return texture(cv);
}

/** All the materials for one rider and bike. */
export class Kit {
  private readonly all: THREE.MeshStandardMaterial[] = [];
  private readonly pictures: THREE.Texture[] = [];

  private keep<T extends THREE.Texture>(t: T): T {
    this.pictures.push(t);
    return t;
  }
  private mat(p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial(p);
    this.all.push(m);
    return m;
  }
  private gloss(p: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial {
    const m = new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: 0.12, roughness: 0.45, metalness: 0.1, ...p });
    this.all.push(m);
    return m;
  }

  readonly paint;
  readonly downTube;
  readonly carbon;
  readonly rim;
  readonly tyre;
  readonly steel;
  readonly black;
  readonly tape;
  readonly saddle;
  readonly bottle;
  readonly cap;
  readonly haze;
  readonly rearLight;
  readonly screen;
  readonly jersey;
  readonly sleeve;
  readonly shorts;
  readonly legs;
  readonly skin;
  readonly hair;
  readonly sock;
  readonly shoe;
  readonly sole;
  readonly helmet;
  readonly lens;
  readonly glove;

  constructor(look: RiderLook) {
    const folds = this.keep(creases(5, 150));
    const legFolds = this.keep(creases(11, 60));
    this.paint = this.gloss({ color: look.frame });
    this.downTube = this.gloss({ map: this.keep(framePicture(look)) });
    this.carbon = this.gloss({ color: '#17191d', roughness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    this.rim = this.gloss({ color: look.rim, clearcoat: 0.5, clearcoatRoughness: 0.35 });
    this.tyre = this.mat({ color: '#1d1f22', roughness: 0.88 });
    this.steel = this.mat({ color: '#b9c0c8', roughness: 0.32, metalness: 0.9 });
    this.black = this.mat({ color: '#17191c', roughness: 0.6, metalness: 0.2 });
    this.tape = this.mat({ color: look.tape, roughness: 0.85 });
    this.saddle = this.mat({ color: '#181a1d', roughness: 0.62 });
    this.bottle = this.mat({ color: '#e3e8ec', roughness: 0.35 });
    this.cap = this.mat({ color: look.jersey, roughness: 0.5 });
    this.haze = this.mat({ color: '#9ba3ab', map: this.keep(spokeHaze()), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6 });
    this.rearLight = this.mat({ color: '#50080a', emissive: '#ff2a1c', emissiveIntensity: 3, roughness: 0.3 });
    this.screen = this.mat({ color: '#0b0f14', emissive: '#7fb4d8', emissiveIntensity: 0.5, roughness: 0.2 });
    this.jersey = this.mat({ map: this.keep(jerseyPicture(look)), bumpMap: folds, bumpScale: 2.2, roughness: 0.78 });
    this.sleeve = this.mat({ color: look.trim === 'sleeves' ? look.trimColour : look.jersey, bumpMap: legFolds, bumpScale: 1.6, roughness: 0.78 });
    this.shorts = this.mat({ color: look.shorts, bumpMap: folds, bumpScale: 1, roughness: 0.66 });
    this.legs = this.mat({ map: this.keep(shortsPicture(look)), bumpMap: legFolds, bumpScale: 0.8, roughness: 0.66 });
    this.skin = this.mat({ color: '#d9a780', roughness: 0.58 });
    this.hair = this.mat({ color: '#3a2a1f', roughness: 0.85 });
    this.sock = this.mat({ color: '#eef0f2', roughness: 0.9 });
    this.shoe = this.gloss({ color: look.shoes, clearcoat: 0.6 });
    this.sole = this.mat({ color: '#101214', roughness: 0.5 });
    this.helmet = this.gloss({ color: look.helmet, side: THREE.DoubleSide });
    this.lens = this.gloss({ color: '#0c1118', roughness: 0.08, metalness: 0.6 });
    this.glove = this.mat({ color: '#1a1c20', roughness: 0.8 });
  }

  /** Light from all round, as of now. */
  reflect(sky: THREE.Texture | null): void {
    for (const m of this.all) {
      if (!m.envMap !== !sky) m.needsUpdate = true;
      m.envMap = sky;
      // The sky's own light is already in the scene: this is for shine, less so on cloth.
      m.envMapIntensity = m.roughness > 0.55 ? 0.12 : 0.8;
    }
  }

  dispose(): void {
    for (const m of this.all) m.dispose();
    for (const t of this.pictures) t.dispose();
  }
}
