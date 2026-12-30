/**
 * View A — "profile racer". A side-on 2.5D slice of the road around the
 * rider, plus a whole-route strip. Canvas2D only, so it is cheap enough for
 * a phone or a Raspberry Pi.
 *
 * Layers, back to front: sky and clouds, two parallax hill ranges, the
 * ground (coloured by grade, with texture), climb shading and summit flags,
 * road markings and posts, ghosts with trails, the rider, then the callout
 * and the whole-route strip.
 */
import type { ReadonlySignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { climbAhead, DEFAULT_JERSEY_COLOUR, elevationAt, findClimbs, type Climb, type GhostState, type Route, type RideSnapshot, riderLook, type RiderLook } from '@wattska/core';
import { myLook, ride, snap, standUpPrompt } from '../store.ts';
import { GhostSmoother } from './ghostSmoothing.ts';
import { DistanceFollower } from './follow.ts';
import { type Box, liftClear } from './fit.ts';

const BEHIND_M = 250;
const AHEAD_M = 1750;
/** Furthest the view zooms out to show a whole climb. */
const MAX_AHEAD_M = 4500;

/** Grade rounded to 0.1 %, so a road at exactly 5 % doesn't flicker across a colour boundary. */
export const steadyGrade = (g: number) => Math.round(g * 1000) / 1000;

export function gradeColour(raw: number): string {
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

/** Everything that carries over from one frame to the next. */
interface FrameState {
  follow: DistanceFollower;
  /** Current look-ahead in metres (eases in and out for climbs). */
  aheadM: number;
  /** Crank angle (radians) for the rider and for ghosts. */
  crank: number;
  ghostCrank: Map<string, number>;
  /** Last ghost distances seen, to tell when a ghost has stopped. */
  ghostD: Map<string, { d: number; t: number }>;
  /** Recent ghost offsets from the rider (m), newest last, for trails. */
  trails: Map<string, { t: number; off: number }[]>;
  lastT: number;
}

/**
 * The side-on profile racer. By default it follows this device's ride; a watch
 * screen passes its own snapshot and stand-up sources instead.
 */
export function ProfileView({
  route,
  source = snap,
  standing,
  look = myLook.value,
}: {
  route: Route;
  source?: ReadonlySignal<RideSnapshot | null>;
  standing?: ReadonlySignal<boolean>;
  look?: RiderLook;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lookRef = useRef(look);
  lookRef.current = look;

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const climbs = findClimbs(route);
    let raf = 0;
    const ghostSmoother = new GhostSmoother();
    const st: FrameState = {
      follow: new DistanceFollower(source.peek()?.distanceM ?? 0),
      aheadM: AHEAD_M,
      crank: 0,
      ghostCrank: new Map(),
      ghostD: new Map(),
      trails: new Map(),
      lastT: performance.now(),
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const now = performance.now();
      const dt = Math.min(0.1, (now - st.lastT) / 1000);
      st.lastT = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const raw: RideSnapshot | null = source.peek();
      const s: RideSnapshot | null = raw ? { ...raw, ghosts: ghostSmoother.update(raw, now) } : (ghostSmoother.update(null), null);
      const d = st.follow.update(raw, route);

      // Zoom out to fit a long climb that's close or under way, then ease back.
      const c = climbAhead(route, climbs, d, 400);
      // Narrow (portrait) screens zoom out less, or the climb turns into a wall.
      const maxAhead = Math.max(AHEAD_M, MAX_AHEAD_M * Math.min(1, canvas.clientWidth / 700));
      const want = c ? Math.min(maxAhead, Math.max(AHEAD_M, c.absEndM - d + 700)) : AHEAD_M;
      st.aheadM += (want - st.aheadM) * Math.min(1, dt * 0.8);

      const riding = s?.state === 'riding';
      const cad = riding ? (s?.cadenceRpm ?? 0) : 0;
      st.crank += (cad / 60) * Math.PI * 2 * dt;
      for (const g of s?.ghosts ?? []) {
        // A ghost that has reached the end of its ride stops pedalling.
        // Snapshots come at 10 Hz, so look for any change in the last second.
        const seen = st.ghostD.get(g.id);
        if (!seen || seen.d !== g.distanceM) st.ghostD.set(g.id, { d: g.distanceM, t: now });
        const moving = riding && now - (st.ghostD.get(g.id)?.t ?? 0) < 1000;
        st.ghostCrank.set(g.id, (st.ghostCrank.get(g.id) ?? 0) + (moving ? (85 / 60) * Math.PI * 2 * dt : 0));
        const tr = st.trails.get(g.id) ?? [];
        if (!tr.length || now - tr.at(-1)!.t > 150) tr.push({ t: now, off: g.distanceM - d });
        while (tr.length && now - tr[0]!.t > 2500) tr.shift();
        st.trails.set(g.id, tr);
      }

      render(ctx, w, h, route, climbs, d, s, st, standing ? standing.peek() : !!standUpPrompt.peek(), markerDistances(source), lookRef.current);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [route, source, standing]);

  return <canvas ref={ref} class="profile-canvas" />;
}

/** Deterministic noise in [0, 1) for a whole number, so textures stick to the road. */
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

function render(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  route: Route,
  climbs: Climb[],
  d: number,
  s: RideSnapshot | null,
  st: FrameState,
  standing: boolean,
  marks: readonly number[],
  look: RiderLook,
) {
  const stripH = Math.max(36, Math.min(70, h * 0.12));
  const mainH = h - stripH;
  const ahead = st.aheadM;
  const behind = BEHIND_M * (ahead / AHEAD_M);
  const from = d - behind;
  const to = d + ahead;
  const xOfM = (m: number) => (w * (m - from)) / (to - from);

  drawSky(ctx, w, mainH, d);

  // Sample the visible window at points fixed to the road (not to the screen), so colours
  // don't shimmer as the view scrolls. One extra column covers the right edge.
  const cols0 = Math.max(60, Math.min(400, Math.round(w / 3)));
  const spanM = (to - from) / cols0;
  const start = Math.floor(from / spanM) * spanM;
  const cols = cols0 + 1;
  const eleAt = (x: number) => (route.loop ? elevationAt(route, x) : elevationAt(route, Math.max(0, Math.min(route.lengthM, x))));
  const eles: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= cols; i++) {
    const e = eleAt(start + spanM * i);
    eles.push(e);
    lo = Math.min(lo, e);
    hi = Math.max(hi, e);
  }
  // Keep at least 40 m of vertical range so flat roads look flat.
  const range = Math.max(40, hi - lo);
  const mid = (hi + lo) / 2;
  const top = mainH * 0.3;
  const bottom = mainH * 0.84;
  const yOf = (e: number) => bottom - ((e - (mid - range / 2)) / range) * (bottom - top);
  const xOf = (i: number) => xOfM(start + spanM * i);
  const roadY = (m: number) => yOf(eleAt(m));

  drawHills(ctx, w, mainH, d);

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
  drawGroundTexture(ctx, w, mainH, from, to, xOfM, roadY);

  // Climbs: a light band over each climb in view. Their summit flags wait until the road's signs are up.
  const summits: { m: number; label: string }[] = [];
  for (const lap of route.loop ? new Set([Math.floor(from / route.lengthM), Math.floor(to / route.lengthM)]) : [0]) {
    const off = lap * route.lengthM;
    for (const c of climbs) {
      const a = c.startM + off;
      const b = c.endM + off;
      if (b < from || a > to) continue;
      drawClimbBand(ctx, a, b, from, to, xOfM, roadY, mainH);
      if (b >= from && b <= to) summits.push({ m: b, label: `${Math.round(c.avgGrade * 1000) / 10} %` });
    }
  }

  // Road surface line, with centre dashes and verge posts that stream past.
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= cols; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, xOf(i), yOf(eles[i]!));
  ctx.stroke();
  drawRoadMarkings(ctx, from, to, xOfM, roadY);
  const signs: Box[] = [];
  drawDistancePosts(ctx, route, from, to, xOfM, roadY, signs);
  drawLapAndFinish(ctx, route, from, to, xOfM, roadY, top, signs);
  drawSegmentLines(ctx, route, from, to, xOfM, roadY, signs);
  for (const c of summits) drawFlag(ctx, xOfM(c.m), roadY(c.m), c.label, w, signs);

  // Ghosts behind the rider in drawing order.
  const rx = xOfM(d);
  const ry = roadY(d);
  drawGhosts(ctx, w, s?.ghosts ?? [], d, st, xOfM, roadY, { from, to });

  // Rider: a cyclist tilted with the road, legs turning at your cadence.
  drawCyclist(ctx, rx, ry, roadAngle(d, xOfM, roadY), st.crank, look.jersey, 1, standing, look);

  // Grade on the road under the rider.
  if (s) {
    const g = steadyGrade(s.grade);
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(13,17,23,0.75)';
    const label = `${g > 0 ? '+' : ''}${(g * 100).toFixed(1)} %`;
    const tw = ctx.measureText(label).width + 10;
    ctx.fillRect(rx - tw / 2, ry + 14, tw, 18);
    ctx.fillStyle = gradeColour(s.grade);
    ctx.fillText(label, rx, ry + 27);
  }

  drawStrip(ctx, w, mainH, stripH, route, d, s?.ghosts ?? [], marks, look.jersey);
}

// ------------------------------------------------------------- background

function drawSky(ctx: CanvasRenderingContext2D, w: number, mainH: number, d: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, mainH);
  sky.addColorStop(0, '#0b1526');
  sky.addColorStop(1, '#1d3557');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, mainH);
  // Clouds drift slowly and move a little with the rider.
  const shift = d * 0.04 + performance.now() / 1000 * 2;
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let k = 0; k < 6; k++) {
    const spacing = 260;
    const base = k * spacing;
    const x = ((((base - shift) % (spacing * 6)) + spacing * 6) % (spacing * 6)) - spacing;
    const y = mainH * (0.08 + hash(k) * 0.16);
    const r = 18 + hash(k + 10) * 14;
    for (let j = 0; j < 4; j++) {
      ctx.beginPath();
      ctx.ellipse(x * (w / (spacing * 5)) + j * r * 0.9, y + (j % 2) * 4, r * 1.3, r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Two hill ranges that scroll slower than the road (parallax). */
function drawHills(ctx: CanvasRenderingContext2D, w: number, mainH: number, d: number) {
  const layer = (factor: number, base: number, amp: number, colour: string, seed: number) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(0, mainH);
    for (let x = 0; x <= w + 8; x += 8) {
      const u = x * 1.6 + d * factor + seed;
      const y = base - amp * (0.55 * Math.sin(u / 310) + 0.3 * Math.sin(u / 133 + 1.3) + 0.15 * Math.sin(u / 57 + 0.7));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, mainH);
    ctx.fill();
  };
  layer(0.08, mainH * 0.5, 30, 'rgba(120,150,190,0.10)', 0);
  layer(0.22, mainH * 0.6, 24, 'rgba(90,130,170,0.13)', 5000);
}

/** Darker strata following the road and speckles fixed to the ground. */
function drawGroundTexture(
  ctx: CanvasRenderingContext2D,
  w: number,
  mainH: number,
  from: number,
  to: number,
  xOfM: (m: number) => number,
  roadY: (m: number) => number,
) {
  const step = (to - from) / Math.max(40, Math.round(w / 8));
  for (const [depth, alpha] of [
    [16, 0.1],
    [40, 0.08],
    [72, 0.06],
  ] as const) {
    ctx.strokeStyle = `rgba(0,0,0,${alpha})`;
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let m = from; m <= to + step; m += step) (m === from ? ctx.moveTo : ctx.lineTo).call(ctx, xOfM(m), Math.min(mainH, roadY(m) + depth));
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  const sp = 12;
  for (let m = Math.ceil(from / sp) * sp; m <= to; m += sp) {
    const n = Math.round(m / sp);
    const x = xOfM(m) + (hash(n) - 0.5) * 6;
    const y = roadY(m) + 8 + hash(n + 1) * 90;
    if (y < mainH - 2) ctx.fillRect(x, y, 2, 2);
  }
}

// ------------------------------------------------------------- road

function drawRoadMarkings(ctx: CanvasRenderingContext2D, from: number, to: number, xOfM: (m: number) => number, roadY: (m: number) => number) {
  // Dashes every 25 m just under the surface line.
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let m = Math.ceil(from / 25) * 25; m <= to; m += 25) {
    ctx.moveTo(xOfM(m), roadY(m) + 5);
    ctx.lineTo(xOfM(m + 10), roadY(m + 10) + 5);
  }
  ctx.stroke();
  // Verge posts every 100 m, with a reflector.
  for (let m = Math.ceil(from / 100) * 100; m <= to; m += 100) {
    if (m % 1000 === 0) continue; // km posts are drawn larger
    const x = xOfM(m);
    const y = roadY(m);
    ctx.fillStyle = 'rgba(230,237,243,0.75)';
    ctx.fillRect(x - 1, y - 11, 2, 11);
    ctx.fillStyle = '#e8702a';
    ctx.fillRect(x - 1, y - 11, 2, 3);
  }
}

function drawDistancePosts(
  ctx: CanvasRenderingContext2D,
  route: Route,
  from: number,
  to: number,
  xOfM: (m: number) => number,
  roadY: (m: number) => number,
  signs: Box[],
) {
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let m = Math.ceil(from / 1000) * 1000; m <= to; m += 1000) {
    if (!route.loop && (m <= 0 || m > route.lengthM)) continue;
    const x = xOfM(m);
    const y = roadY(m);
    const shown = route.loop ? ((m % route.lengthM) + route.lengthM) % route.lengthM : m;
    if (route.loop && shown === 0) continue; // the lap line marks it
    ctx.fillStyle = '#e6edf3';
    ctx.fillRect(x - 1.5, y - 30, 3, 30);
    const label = `${Math.round(shown / 1000)} km`;
    const tw = ctx.measureText(label).width + 8;
    ctx.fillStyle = '#e6edf3';
    ctx.fillRect(x - tw / 2, y - 46, tw, 16);
    ctx.fillStyle = '#0d1117';
    ctx.fillText(label, x, y - 34);
    signs.push({ x0: x - tw / 2, y0: y - 46, x1: x + tw / 2, y1: y });
  }
}

function chequer(ctx: CanvasRenderingContext2D, x: number, y: number, wd: number, ht: number, sq: number) {
  for (let r = 0; r * sq < ht; r++)
    for (let c = 0; c * sq < wd; c++) {
      ctx.fillStyle = (r + c) % 2 ? '#0d1117' : '#f0f6fc';
      ctx.fillRect(x + c * sq, y + r * sq, Math.min(sq, wd - c * sq), Math.min(sq, ht - r * sq));
    }
}

/** Where a timed climb or sprint starts and finishes. */
function drawSegmentLines(ctx: CanvasRenderingContext2D, route: Route, from: number, to: number, xOfM: (m: number) => number, roadY: (m: number) => number, signs: Box[]) {
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const l of route.segmentLines ?? []) {
    if (l.d < from || l.d > to) continue;
    const x = xOfM(l.d);
    const y = roadY(l.d);
    const label = l.end ? 'Finish' : l.name;
    const half = ctx.measureText(label).width / 2 + 5;
    ctx.fillStyle = l.kind === 'climb' ? '#e5534b' : '#3fb950';
    ctx.fillRect(x - 1.5, y - 62, 3, 62);
    ctx.fillRect(x - half, y - 78, half * 2, 16);
    ctx.fillStyle = '#0d1117';
    ctx.fillText(label, x, y - 66);
    signs.push({ x0: x - half, y0: y - 78, x1: x + half, y1: y });
  }
}

function drawLapAndFinish(
  ctx: CanvasRenderingContext2D,
  route: Route,
  from: number,
  to: number,
  xOfM: (m: number) => number,
  roadY: (m: number) => number,
  top: number,
  signs: Box[],
) {
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const lapLine = (x: number, y: number, label: string) => {
    chequer(ctx, x - 4, y - 44, 8, 44, 4);
    ctx.fillStyle = '#f0f6fc';
    ctx.fillText(label, x, y - 50);
    const half = ctx.measureText(label).width / 2;
    signs.push({ x0: x - half, y0: y - 61, x1: x + half, y1: y });
  };
  if (route.lapLinesM) {
    // A world course: its start/finish line where the course comes round again (a ride road there has no end).
    route.lapLinesM.forEach((m, i) => {
      if (m <= 0 || m < from || m > to) return;
      lapLine(xOfM(m), roadY(m), `Lap ${i + 1}`);
    });
  } else if (route.loop) {
    const every = route.turnsBackAtM ?? route.lengthM;
    for (let m = Math.ceil(from / every) * every; m <= to; m += every) {
      if (m <= 0) continue;
      const n = Math.round(m / every);
      lapLine(xOfM(m), roadY(m), route.turnsBackAtM == null ? `Lap ${n + 1}` : n % 2 ? 'Finish' : 'Start');
    }
  } else if (route.lengthM > from && route.lengthM < to) {
    // Finish banner on two poles.
    const x = xOfM(route.lengthM);
    const y = roadY(route.lengthM);
    const bannerY = Math.min(y - 60, top - 10);
    ctx.fillStyle = '#c9d1d9';
    ctx.fillRect(x - 32, bannerY, 3, y - bannerY);
    ctx.fillRect(x + 29, bannerY, 3, y - bannerY);
    chequer(ctx, x - 32, bannerY, 64, 16, 8);
    ctx.fillStyle = '#f0f6fc';
    ctx.fillText('FINISH', x, bannerY - 6);
  }
}

function drawClimbBand(
  ctx: CanvasRenderingContext2D,
  a: number,
  b: number,
  from: number,
  to: number,
  xOfM: (m: number) => number,
  roadY: (m: number) => number,
  mainH: number,
) {
  const lo = Math.max(a, from);
  const hi = Math.min(b, to);
  const step = Math.max(10, (hi - lo) / 60);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.beginPath();
  ctx.moveTo(xOfM(lo), mainH);
  for (let m = lo; m <= hi; m += step) ctx.lineTo(xOfM(m), roadY(m) - 6);
  ctx.lineTo(xOfM(hi), roadY(hi) - 6);
  ctx.lineTo(xOfM(hi), mainH);
  ctx.fill();
  if (a >= from) {
    // Start of the climb: a thin dashed line up from the road.
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(xOfM(a), roadY(a));
    ctx.lineTo(xOfM(a), roadY(a) - 40);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** A flag at a climb's summit, on a pole tall enough to hold its label clear of the signs already up. */
function drawFlag(ctx: CanvasRenderingContext2D, x: number, y: number, grade: string, w: number, signs: Box[]) {
  ctx.font = '11px system-ui, sans-serif';
  const label = `Top · ${grade}`;
  // Keep the label on screen near the right edge.
  const right = x > w - 90;
  const tx = right ? x - 4 : x + 4;
  const tw = ctx.measureText(label).width;
  // The label and the flag under it.
  const box: Box = { x0: right ? tx - tw : x, y0: y - 57, x1: right ? x + 22 : tx + tw, y1: y - 30 };
  const lift = liftClear(box, signs);
  signs.push({ ...box, y0: box.y0 - lift, y1: box.y1 - lift });
  const tip = y - 42 - lift;
  ctx.fillStyle = '#e6edf3';
  ctx.fillRect(x - 1, tip, 2, y - tip);
  ctx.fillStyle = '#d6336c';
  ctx.beginPath();
  ctx.moveTo(x + 1, tip);
  ctx.lineTo(x + 22, tip + 6);
  ctx.lineTo(x + 1, tip + 12);
  ctx.fill();
  ctx.textAlign = right ? 'right' : 'left';
  ctx.fillStyle = '#e6edf3';
  ctx.fillText(label, tx, tip - 5);
}

// ------------------------------------------------------------- riders

/**
 * The on-screen angle of the drawn road at `m` (canvas radians: negative when it
 * rises to the right), measured across the bike's own wheelbase so the wheels
 * sit on the line.
 */
function roadAngle(m: number, xOfM: (m: number) => number, roadY: (m: number) => number): number {
  // Half the wheelbase in metres at the current zoom, but at least a few metres so noise doesn't twitch it.
  const pxPerM = Math.abs(xOfM(m + 1) - xOfM(m)) || 1;
  const half = Math.max(3, 14 / pxPerM);
  return Math.atan2(roadY(m + half) - roadY(m - half), xOfM(m + half) - xOfM(m - half));
}

/**
 * A side-on cyclist at (x, y) on the road, rotated by `angle` (canvas radians,
 * the angle of the road on screen). `crank` turns the pedals; `standing` lifts
 * the rider out of the saddle.
 */
function drawCyclist(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  crank: number,
  colour: string,
  alpha: number,
  standing: boolean,
  /** The rider's own clothes and bike; a ghost is one colour all over. */
  look?: RiderLook,
) {
  ctx.save();
  ctx.translate(x, y);
  // Follow the road as drawn, short of near-vertical walls on very steep, zoomed-in profiles.
  ctx.rotate(Math.max(-0.7, Math.min(0.7, angle)));
  ctx.scale(1.25, 1.25);
  ctx.globalAlpha = alpha;
  const R = 7; // wheel radius
  const rear = { x: -11, y: -R };
  const front = { x: 11, y: -R };
  const bb = { x: -1, y: -R };
  const seat = { x: -5, y: -R - 12 };
  const bars = { x: 8, y: -R - 13 };
  // Glow under the rider so they stand out.
  if (alpha === 1) {
    ctx.shadowColor = colour;
    ctx.shadowBlur = 12;
  }
  ctx.strokeStyle = alpha === 1 ? '#e6edf3' : colour;
  ctx.lineWidth = 1.6;
  for (const wh of [rear, front]) {
    ctx.beginPath();
    ctx.arc(wh.x, wh.y, R, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  // Frame: the starting graphite would vanish against the hills, so it stays the jersey's colour.
  ctx.strokeStyle = look && look.frame !== riderLook({}).frame ? look.frame : colour;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(rear.x, rear.y);
  ctx.lineTo(bb.x, bb.y);
  ctx.lineTo(seat.x, seat.y + 2);
  ctx.lineTo(rear.x, rear.y);
  ctx.moveTo(bb.x, bb.y);
  ctx.lineTo(bars.x - 1, bars.y + 3);
  ctx.lineTo(seat.x, seat.y + 2);
  ctx.moveTo(bars.x - 1, bars.y + 3);
  ctx.lineTo(front.x, front.y);
  ctx.stroke();
  // Pedals.
  const crankLen = 4;
  const p1 = { x: bb.x + Math.cos(crank) * crankLen, y: bb.y + Math.sin(crank) * crankLen };
  const p2 = { x: bb.x - Math.cos(crank) * crankLen, y: bb.y - Math.sin(crank) * crankLen };
  // Rider: hips over the saddle (or forward and up when standing), shoulders towards the bars.
  const hip = standing ? { x: seat.x + 5, y: seat.y - 5 } : { x: seat.x, y: seat.y - 1 };
  const shoulder = standing ? { x: bars.x - 1, y: bars.y - 10 } : { x: bars.x - 5, y: bars.y - 7 };
  const leg = (p: { x: number; y: number }) => {
    // Knee by two-bone IK with thigh and shin of 8 px, knee forward.
    const dx = p.x - hip.x;
    const dy = p.y - hip.y;
    const dist = Math.min(15.5, Math.hypot(dx, dy));
    const a = Math.atan2(dy, dx);
    const k = Math.acos(Math.min(1, dist / 16));
    const knee = { x: hip.x + Math.cos(a - k) * 8, y: hip.y + Math.sin(a - k) * 8 };
    ctx.beginPath();
    ctx.moveTo(hip.x, hip.y);
    ctx.lineTo(knee.x, knee.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  ctx.strokeStyle = colour;
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.6;
  ctx.globalAlpha = alpha * 0.6;
  leg(p2); // far leg, fainter
  ctx.globalAlpha = alpha;
  leg(p1);
  ctx.beginPath();
  ctx.moveTo(hip.x, hip.y);
  ctx.lineTo(shoulder.x, shoulder.y);
  ctx.lineTo(bars.x, bars.y);
  ctx.stroke();
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(shoulder.x + 3, shoulder.y - 4, 3.2, 0, Math.PI * 2);
  ctx.fill();
  if (look) {
    // Helmet: the top half of the head.
    ctx.fillStyle = look.helmet;
    ctx.beginPath();
    ctx.arc(shoulder.x + 3, shoulder.y - 4.4, 3.8, Math.PI * 0.95, Math.PI * 2.05);
    ctx.fill();
  }
  ctx.restore();
}

function drawGhosts(
  ctx: CanvasRenderingContext2D,
  w: number,
  ghosts: GhostState[],
  d: number,
  st: FrameState,
  xOfM: (m: number) => number,
  roadY: (m: number) => number,
  edges: { from: number; to: number },
) {
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const labelXs: number[] = [];
  for (const g of ghosts) {
    const colour = GHOST_COLOURS[g.kind];
    const gx = xOfM(g.distanceM);
    if (gx < -10 || gx > w + 10) {
      // Off screen: an arrow at the edge with the gap in metres.
      const left = gx < 0;
      const ex = left ? 10 : w - 10;
      // Near the road at that edge (the HUD covers the top of the canvas).
      const ey = roadY(left ? edges.from : edges.to) - 30 - labelXs.filter((x) => x === ex).length * 18;
      labelXs.push(ex);
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(ex + (left ? -6 : 6), ey);
      ctx.lineTo(ex + (left ? 4 : -4), ey - 6);
      ctx.lineTo(ex + (left ? 4 : -4), ey + 6);
      ctx.fill();
      ctx.textAlign = left ? 'left' : 'right';
      ctx.fillText(`${g.label} ${Math.round(Math.abs(g.distanceM - d))} m`, left ? ex + 8 : ex - 8, ey + 4);
      ctx.textAlign = 'center';
      continue;
    }
    // Trail: where the ghost was relative to you over the last couple of seconds.
    const tr = st.trails.get(g.id) ?? [];
    if (tr.length > 1) {
      ctx.lineCap = 'round';
      for (let i = 1; i < tr.length; i++) {
        const a = d + tr[i - 1]!.off;
        const b = d + tr[i]!.off;
        ctx.strokeStyle = colour;
        ctx.globalAlpha = (i / tr.length) * 0.45;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(xOfM(a), roadY(a) - 10);
        ctx.lineTo(xOfM(b), roadY(b) - 10);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const gy = roadY(g.distanceM);
    drawCyclist(ctx, gx, gy, roadAngle(g.distanceM, xOfM, roadY), st.ghostCrank.get(g.id) ?? 0, colour, 0.6, false);
    // Stack labels of ghosts that are close together so they stay readable.
    const stack = labelXs.filter((x) => Math.abs(x - gx) < 60).length;
    labelXs.push(gx);
    ctx.fillStyle = colour;
    ctx.fillText(g.label, gx, gy - 50 - stack * 13);
  }
}

// ------------------------------------------------------------- overlays

/** Where this device's test ride has markers (none for a watch screen, which has no ride of its own). */
export function markerDistances(source: ReadonlySignal<RideSnapshot | null>): readonly number[] {
  if (source !== snap) return [];
  return ride.peek()?.markers.map((m) => m.distanceM) ?? [];
}

/** Test-ride markers on the strip. */
const MARKER_COLOUR = '#ff7b72';

export function drawStrip(
  ctx: CanvasRenderingContext2D,
  w: number,
  mainH: number,
  stripH: number,
  route: Route,
  d: number,
  ghosts: GhostState[],
  marks: readonly number[] = [],
  colour: string = DEFAULT_JERSEY_COLOUR,
) {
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
  const frac = (m: number) => (route.loop ? (((m % route.lengthM) + route.lengthM) % route.lengthM) / route.lengthM : Math.min(1, Math.max(0, m / route.lengthM)));
  const prog = frac(d);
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
  // Ghost markers: small triangles above the strip line.
  for (const g of ghosts) {
    const gx = w * frac(g.distanceM);
    const gy = sy(elevationAt(route, g.distanceM));
    ctx.fillStyle = GHOST_COLOURS[g.kind];
    ctx.beginPath();
    ctx.moveTo(gx, gy - 2);
    ctx.lineTo(gx - 5, gy - 10);
    ctx.lineTo(gx + 5, gy - 10);
    ctx.fill();
  }
  // Test-ride markers: a thin line with a numbered tab at the top.
  ctx.font = 'bold 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  marks.forEach((m, i) => {
    const x = w * frac(m);
    ctx.fillStyle = MARKER_COLOUR;
    ctx.fillRect(x - 0.5, mainH + 2, 1, stripH - 4);
    ctx.fillRect(x - 6, mainH + 2, 12, 11);
    ctx.fillStyle = '#0d1117';
    ctx.fillText(String(i + 1), x, mainH + 11);
  });
  ctx.fillStyle = colour;
  ctx.fillRect(w * prog - 1.5, mainH + 2, 3, stripH - 4);
}
