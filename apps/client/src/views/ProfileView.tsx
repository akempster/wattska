/**
 * View A — "profile racer". A side-on 2.5D slice of the road around the
 * rider, plus a whole-route strip. Canvas2D only, so it is cheap enough for
 * a phone or a Raspberry Pi.
 */
import { useEffect, useRef } from 'preact/hooks';
import { elevationAt, type Route, type RideSnapshot } from '@neutron/core';
import { snap } from '../store.ts';

const BEHIND_M = 250;
const AHEAD_M = 1750;

/** Grade rounded to 0.1 %, so a road at exactly 5 % doesn't flicker across a colour boundary. */
export const steadyGrade = (g: number) => Math.round(g * 1000) / 1000;

function gradeColour(raw: number): string {
  // Flat → teal, 2 % → amber, 5 % → orange, 8 %+ → red, descents → blue. Opaque, so strips never double up.
  const g = steadyGrade(raw);
  if (g < -0.01) return '#3b82f6';
  if (g < 0.02) return '#2bb38a';
  if (g < 0.05) return '#d9a400';
  if (g < 0.08) return '#e8702a';
  return '#d6336c';
}

/** Ghost colours: best = purple, last ride = blue, bot = grey (the rider is gold). */
const GHOST_COLOURS = { pr: '#bc8cff', self: '#58a6ff', bot: '#9aa4ae' } as const;

export function ProfileView({ route }: { route: Route }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let shownD = snap.peek()?.distanceM ?? 0;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s: RideSnapshot | null = snap.peek();
      // Extrapolate between 10 Hz snapshots for smooth motion.
      let target = s ? s.distanceM + (s.state === 'riding' ? (s.speedMs * (Date.now() - s.t)) / 1000 : 0) : 0;
      if (!route.loop) target = Math.min(target, route.lengthM);
      const jump = Math.abs(target - shownD) > 200;
      shownD = jump ? target : shownD + (target - shownD) * 0.25;
      render(ctx, w, h, route, shownD, s);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [route]);

  return <canvas ref={ref} class="profile-canvas" />;
}

function render(ctx: CanvasRenderingContext2D, w: number, h: number, route: Route, d: number, s: RideSnapshot | null) {
  const stripH = Math.max(36, Math.min(70, h * 0.12));
  const mainH = h - stripH;

  // Sky
  const sky = ctx.createLinearGradient(0, 0, 0, mainH);
  sky.addColorStop(0, '#0b1526');
  sky.addColorStop(1, '#1d3557');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, mainH);

  // Sample the visible window at points fixed to the road (not to the screen), so colours
  // don't shimmer as the view scrolls. One extra column covers the right edge.
  const from = d - BEHIND_M;
  const to = d + AHEAD_M;
  const cols0 = Math.max(60, Math.min(400, Math.round(w / 3)));
  const spanM = (to - from) / cols0;
  const start = Math.floor(from / spanM) * spanM;
  const cols = cols0 + 1;
  const eles: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= cols; i++) {
    const x = start + spanM * i;
    const e = route.loop || (x >= 0 && x <= route.lengthM) ? elevationAt(route, x) : elevationAt(route, Math.max(0, Math.min(route.lengthM, x)));
    eles.push(e);
    lo = Math.min(lo, e);
    hi = Math.max(hi, e);
  }
  // Keep at least 40 m of vertical range so flat roads look flat.
  const range = Math.max(40, hi - lo);
  const mid = (hi + lo) / 2;
  const top = mainH * 0.28;
  const bottom = mainH * 0.86;
  const yOf = (e: number) => bottom - ((e - (mid - range / 2)) / range) * (bottom - top);
  const xOf = (i: number) => (w * (start + spanM * i - from)) / (to - from);

  // Distant hills for depth.
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.beginPath();
  ctx.moveTo(0, mainH);
  for (let i = 0; i <= cols; i++) {
    const x = start + spanM * i;
    ctx.lineTo(xOf(i), mainH * 0.45 + Math.sin(x / 420) * 22 + Math.sin(x / 170) * 9);
  }
  ctx.lineTo(w, mainH);
  ctx.fill();

  // Ground, coloured by local grade: each run of one colour is a single shape.
  let i0 = 0;
  for (let i = 0; i < cols; i++) {
    const c = gradeColour((eles[i + 1]! - eles[i]!) / spanM);
    const next = i + 1 < cols ? gradeColour((eles[i + 2]! - eles[i + 1]!) / spanM) : null;
    if (c === next) continue;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(xOf(i0), mainH);
    for (let k = i0; k <= i + 1; k++) ctx.lineTo(xOf(k), yOf(eles[k]!));
    ctx.lineTo(xOf(i + 1), mainH);
    ctx.closePath();
    ctx.fill();
    i0 = i + 1;
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= cols; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, xOf(i), yOf(eles[i]!));
  ctx.stroke();

  // Distance markers every 500 m.
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let m = Math.ceil(from / 500) * 500; m <= to; m += 500) {
    if (!route.loop && (m < 0 || m > route.lengthM)) continue;
    const i = ((m - from) / (to - from)) * cols;
    const x = (w * (m - from)) / (to - from);
    const y = yOf(elevationAt(route, m));
    ctx.fillRect(x - 0.5, y - 14, 1, 14);
    const shown = route.loop ? ((m % route.lengthM) + route.lengthM) % route.lengthM : m;
    ctx.fillText(`${(shown / 1000).toFixed(1)}`, x, y - 18);
    void i;
  }

  // Finish line on point-to-point routes.
  if (!route.loop && route.lengthM > from && route.lengthM < to) {
    const x = (w * (route.lengthM - from)) / (to - from);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 2, top - 30, 4, bottom - top + 40);
  }

  // Rider.
  const rx = (w * (d - from)) / (to - from);
  const ry = yOf(elevationAt(route, d));
  ctx.fillStyle = '#f0b429';
  ctx.shadowColor = '#f0b429';
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(rx, ry - 10, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0d1117';
  ctx.beginPath();
  ctx.arc(rx, ry - 10, 4, 0, Math.PI * 2);
  ctx.fill();

  // Ghosts: translucent dots in their own colour, labelled; an arrow at the edge when off screen.
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const labelXs: number[] = [];
  for (const g of s?.ghosts ?? []) {
    const colour = GHOST_COLOURS[g.kind];
    const gx = (w * (g.distanceM - from)) / (to - from);
    ctx.fillStyle = colour;
    if (gx < 0 || gx > w) {
      const ex = gx < 0 ? 8 : w - 8;
      const ey = 14;
      ctx.beginPath();
      ctx.moveTo(ex + (gx < 0 ? -6 : 6), ey);
      ctx.lineTo(ex + (gx < 0 ? 4 : -4), ey - 6);
      ctx.lineTo(ex + (gx < 0 ? 4 : -4), ey + 6);
      ctx.fill();
      continue;
    }
    const gy = yOf(elevationAt(route, g.distanceM)) - 10;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.arc(gx, gy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    // Stack labels of ghosts that are close together so they stay readable.
    const stack = labelXs.filter((x) => Math.abs(x - gx) < 60).length;
    labelXs.push(gx);
    ctx.fillText(g.label, gx, gy - 12 - stack * 13);
  }

  // Whole-route strip.
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, mainH, w, stripH);
  let sLo = Infinity;
  let sHi = -Infinity;
  const n = Math.min(route.points.length, Math.round(w));
  const stripE: number[] = [];
  for (let i = 0; i <= n; i++) {
    const e = elevationAt(route, (route.lengthM * i) / n);
    stripE.push(e);
    sLo = Math.min(sLo, e);
    sHi = Math.max(sHi, e);
  }
  const sRange = Math.max(30, sHi - sLo);
  const sy = (e: number) => mainH + stripH - 6 - ((e - sLo) / sRange) * (stripH - 14);
  ctx.fillStyle = '#30363d';
  ctx.beginPath();
  ctx.moveTo(0, mainH + stripH);
  for (let i = 0; i <= n; i++) ctx.lineTo((w * i) / n, sy(stripE[i]!));
  ctx.lineTo(w, mainH + stripH);
  ctx.fill();
  const prog = route.loop ? (((d % route.lengthM) + route.lengthM) % route.lengthM) / route.lengthM : Math.min(1, d / route.lengthM);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, mainH, w * prog, stripH);
  ctx.clip();
  ctx.fillStyle = '#1f6feb';
  ctx.beginPath();
  ctx.moveTo(0, mainH + stripH);
  for (let i = 0; i <= n; i++) ctx.lineTo((w * i) / n, sy(stripE[i]!));
  ctx.lineTo(w, mainH + stripH);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#f0b429';
  ctx.fillRect(w * prog - 1.5, mainH + 2, 3, stripH - 4);
}
