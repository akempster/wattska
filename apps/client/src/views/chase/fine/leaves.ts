/** Pictures the fine foliage is cut from, drawn here rather than downloaded. */
import * as THREE from 'three';
import { xorshift } from '../random.ts';

const SIZE = 512;

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas');
  cv.width = cv.height = SIZE;
  return [cv, cv.getContext('2d')!];
}

/** Holes in the picture keep the leaves' colour, so no dark edges show round them when it's scaled down. */
function texture(cv: HTMLCanvasElement, ctx: CanvasRenderingContext2D, under: string): THREE.Texture {
  const img = ctx.getImageData(0, 0, SIZE, SIZE);
  const c = new THREE.Color(under).getRGB({ r: 0, g: 0, b: 0 } as THREE.RGB, THREE.SRGBColorSpace);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]! / 255;
    px[i] = px[i]! * a + c.r * 255 * (1 - a);
    px[i + 1] = px[i + 1]! * a + c.g * 255 * (1 - a);
    px[i + 2] = px[i + 2]! * a + c.b * 255 * (1 - a);
  }
  void cv;
  const t = new THREE.DataTexture(new Uint8Array(px.buffer.slice(0)), SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.flipY = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** The strip along the foot of each picture is solid bark. In texture coordinates. */
export const BARK_V = 0.12;

function bark(ctx: CanvasRenderingContext2D, rand: () => number): void {
  const top = SIZE * (1 - BARK_V);
  ctx.fillStyle = '#b9b0a4';
  ctx.fillRect(0, top, SIZE, SIZE - top);
  for (let i = 0; i < 260; i++) {
    const v = 90 + Math.floor(rand() * 130);
    ctx.fillStyle = `rgba(${v},${v * 0.95},${v * 0.88},0.5)`;
    ctx.fillRect(rand() * SIZE, top + rand() * (SIZE - top), 2 + rand() * 5, 6 + rand() * 40);
  }
}

/** A spray of broad leaves on twigs: pale, to be tinted. */
export function leafSpray(seed: number): THREE.Texture {
  const rand = xorshift(seed);
  const [cv, ctx] = canvas();
  const H = SIZE * (1 - BARK_V);
  const cx = SIZE / 2;
  const cy = H / 2;
  const R = H * 0.44;
  ctx.lineCap = 'round';
  const leaf = (x: number, y: number, a: number, len: number, light: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    const v = (k: number) => Math.min(255, Math.round(k * light));
    ctx.fillStyle = `rgb(${v(205)},${v(222)},${v(180)})`;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.25, -len * 0.36, len * 0.75, -len * 0.3, len, 0);
    ctx.bezierCurveTo(len * 0.75, len * 0.3, len * 0.25, len * 0.36, 0, 0);
    ctx.fill();
    ctx.strokeStyle = `rgba(${v(150)},${v(170)},${v(120)},0.8)`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len * 0.9, 0);
    ctx.stroke();
    ctx.restore();
  };
  for (let t = 0; t < 11; t++) {
    const a = (t / 11) * Math.PI * 2 + rand() * 0.5;
    const l = R * (0.6 + rand() * 0.35);
    ctx.strokeStyle = '#8d8064';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
    ctx.stroke();
    // Back leaves first, darker.
    for (let k = 0; k < 15; k++) {
      const u = 0.15 + (k / 15) * 0.9;
      const side = k % 2 ? 1 : -1;
      leaf(cx + Math.cos(a) * l * u, cy + Math.sin(a) * l * u, a + side * (0.5 + rand() * 0.8), 34 + rand() * 24, 0.62 + (k / 15) * 0.3 + rand() * 0.22);
    }
  }
  bark(ctx, rand);
  return texture(cv, ctx, '#8fa07a');
}

/** A conifer's branch, its needles along side twigs, running left to right. */
export function needleSpray(seed: number): THREE.Texture {
  const rand = xorshift(seed);
  const [cv, ctx] = canvas();
  const H = SIZE * (1 - BARK_V);
  const mid = H / 2;
  ctx.lineCap = 'round';
  const needles = (x0: number, y0: number, x1: number, y1: number, len: number) => {
    const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 3);
    const a = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const x = x0 + (x1 - x0) * u;
      const y = y0 + (y1 - y0) * u;
      for (const s of [-1, 1]) {
        const v = 0.55 + rand() * 0.45 + u * 0.12;
        ctx.strokeStyle = `rgb(${Math.min(255, Math.round(188 * v))},${Math.min(255, Math.round(214 * v))},${Math.min(255, Math.round(182 * v))})`;
        ctx.lineWidth = 2.4;
        const b = a + s * (0.55 + rand() * 0.45);
        const l = len * (0.7 + rand() * 0.5) * (1 - u * 0.4);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l);
        ctx.stroke();
      }
    }
  };
  for (let i = 0; i < 17; i++) {
    const u = 0.03 + (i / 17) * 0.88;
    const reach = H * 0.46 * Math.sin(Math.min(1, u * 2.6 + 0.25) * Math.PI * 0.5) * (1.05 - u * 0.85);
    for (const s of [-1, 1]) {
      const x = u * SIZE;
      const y = mid + (rand() - 0.5) * 6;
      needles(x, y, x + reach * 0.75, y + s * reach, 20);
    }
  }
  needles(0, mid, SIZE * 0.97, mid, 24);
  ctx.strokeStyle = '#77654d';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(SIZE * 0.8, mid);
  ctx.stroke();
  bark(ctx, rand);
  return texture(cv, ctx, '#7f9378');
}
