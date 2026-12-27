/**
 * Small dependency-free canvas charts: stacked time-series panels with a
 * shared crosshair, a log-scale power-duration curve, and a workout profile.
 */
import { useEffect, useRef } from 'preact/hooks';
import { stepTarget, type Workout } from '@neutron/core';
import { valueScale } from './fit.ts';

function setupCanvas(c: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function useResize(ref: { current: HTMLCanvasElement | null }, draw: () => void, deps: unknown[]) {
  useEffect(() => {
    draw();
    const ro = new ResizeObserver(() => draw());
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const ZONE_COLOURS = ['#868e96', '#4dabf7', '#51cf66', '#fcc419', '#ff922b', '#ff6b6b', '#cc5de8'];

/** Coggan power zone (0-based) for a fraction of FTP. */
export function powerZone(fraction: number): number {
  if (fraction < 0.56) return 0;
  if (fraction < 0.76) return 1;
  if (fraction < 0.91) return 2;
  if (fraction < 1.06) return 3;
  if (fraction < 1.21) return 4;
  if (fraction < 1.5) return 5;
  return 6;
}

const fmtT = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

// ------------------------------------------------------------ time series

export interface Panel {
  label: string;
  unit: string;
  color: string;
  values: (number | null)[];
  digits?: number;
  /** Fill under the line. */
  fill?: boolean;
  /** Fix the lower bound at 0. */
  zero?: boolean;
}

export function TimeSeries({ t, panels, smooth = 1 }: { t: number[]; panels: Panel[]; smooth?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const hover = useRef<number | null>(null);
  const PANEL_H = 96;

  const smoothed = panels.map((p) => {
    if (smooth <= 1) return p.values;
    const out: (number | null)[] = [];
    let sum = 0;
    let n = 0;
    const q: (number | null)[] = [];
    for (const v of p.values) {
      q.push(v);
      if (v != null) {
        sum += v;
        n++;
      }
      if (q.length > smooth) {
        const o = q.shift();
        if (o != null) {
          sum -= o;
          n--;
        }
      }
      out.push(n ? sum / n : null);
    }
    return out;
  });

  const draw = () => {
    const c = ref.current;
    if (!c) return;
    const { ctx, w } = setupCanvas(c);
    const left = 44;
    const right = 8;
    const tMax = t[t.length - 1] ?? 1;
    const xOf = (s: number) => left + ((w - left - right) * s) / Math.max(1, tMax);
    panels.forEach((p, pi) => {
      const vals = smoothed[pi]!;
      const top = pi * PANEL_H + 16;
      const bottom = (pi + 1) * PANEL_H - 6;
      const { lo, hi } = valueScale(vals, p.zero);
      const yOf = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
      ctx.fillStyle = '#8b949e';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${p.label} (${p.unit})`, left, top - 4);
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round(hi)), left - 6, top + 8);
      ctx.fillText(String(Math.round(lo)), left - 6, bottom);
      ctx.strokeStyle = '#30363d';
      ctx.beginPath();
      ctx.moveTo(left, bottom + 0.5);
      ctx.lineTo(w - right, bottom + 0.5);
      ctx.stroke();
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let pen = false;
      const step = Math.max(1, Math.floor(vals.length / (w * 1.5)));
      for (let i = 0; i < vals.length; i += step) {
        const v = vals[i];
        if (v == null) {
          pen = false;
          continue;
        }
        const x = xOf(t[i]!);
        const y = yOf(v);
        if (pen) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        pen = true;
      }
      ctx.stroke();
      if (p.fill) {
        ctx.lineTo(xOf(tMax), bottom);
        ctx.lineTo(xOf(0), bottom);
        ctx.globalAlpha = 0.15;
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    });
    // Time axis labels.
    ctx.fillStyle = '#8b949e';
    // As many as fit side by side, the last one kept inside the edge.
    const widest = ctx.measureText(fmtT(tMax)).width;
    const ticks = Math.max(1, Math.min(6, Math.floor((w - left - right) / (widest * 1.5 + 10))));
    for (let k = 0; k <= ticks; k++) {
      const s = (tMax * k) / ticks;
      ctx.textAlign = k === ticks ? 'right' : 'center';
      ctx.fillText(fmtT(s), xOf(s), panels.length * PANEL_H + 12);
    }
    // Crosshair.
    const hi = hover.current;
    if (hi != null && t[hi] != null) {
      const x = xOf(t[hi]!);
      ctx.strokeStyle = '#e6edf3';
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, panels.length * PANEL_H);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.textAlign = x > w - 140 ? 'right' : 'left';
      const tx = x > w - 140 ? x - 6 : x + 6;
      ctx.fillStyle = '#e6edf3';
      ctx.font = '12px system-ui, sans-serif';
      panels.forEach((p, pi) => {
        const v = smoothed[pi]![hi];
        ctx.fillText(v == null ? '–' : `${v.toFixed(p.digits ?? 0)} ${p.unit}`, tx, pi * PANEL_H + 30);
      });
      ctx.fillStyle = '#8b949e';
      ctx.fillText(fmtT(t[hi]!), tx, panels.length * PANEL_H - 10);
    }
  };

  useResize(ref, draw, [t, panels, smooth]);

  const onMove = (e: PointerEvent) => {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    const left = 44;
    const tMax = t[t.length - 1] ?? 1;
    const s = ((e.clientX - r.left - left) / (r.width - left - 8)) * tMax;
    let lo = 0;
    let hi = t.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    hover.current = Math.max(0, Math.min(t.length - 1, lo));
    draw();
  };

  return (
    <canvas
      ref={ref}
      class="chart"
      style={{ height: `${panels.length * PANEL_H + 18}px` }}
      onPointerMove={onMove}
      onPointerLeave={() => {
        hover.current = null;
        draw();
      }}
    />
  );
}

// ------------------------------------------------------------ power curve

export interface CurveLine {
  label: string;
  color: string;
  points: Record<string, number>;
}

export function PowerCurveChart({ lines, height = 220 }: { lines: CurveLine[]; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = () => {
    const c = ref.current;
    if (!c) return;
    const { ctx, w, h } = setupCanvas(c);
    const left = 40;
    const bottom = h - 22;
    const top = 30; // the legend has the row above to itself, clear of the lines
    const all = lines.flatMap((l) => Object.entries(l.points).map(([d, v]) => [Number(d), v] as const));
    if (!all.length) {
      ctx.fillStyle = '#8b949e';
      ctx.fillText('No power data yet', left, h / 2);
      return;
    }
    const dMax = Math.max(60, ...all.map(([d]) => d));
    const pMax = Math.max(...all.map(([, v]) => v)) * 1.1;
    const xOf = (d: number) => left + ((w - left - 10) * Math.log(d)) / Math.log(dMax);
    const yOf = (p: number) => bottom - ((bottom - top) * p) / pMax;
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#8b949e';
    ctx.strokeStyle = '#30363d';
    ctx.textAlign = 'center';
    for (const [d, lab] of [
      [1, '1s'],
      [5, '5s'],
      [15, '15s'],
      [60, '1m'],
      [300, '5m'],
      [1200, '20m'],
      [3600, '1h'],
      [7200, '2h'],
    ] as const) {
      if (d > dMax) continue;
      const x = xOf(d);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.fillText(lab, x, h - 6);
    }
    ctx.textAlign = 'right';
    for (let k = 0; k <= 4; k++) {
      const p = (pMax * k) / 4;
      ctx.fillText(String(Math.round(p)), left - 4, yOf(p) + 4);
    }
    for (const l of lines) {
      const pts = Object.entries(l.points)
        .map(([d, v]) => [Number(d), v] as const)
        .sort((a, b) => a[0] - b[0]);
      ctx.strokeStyle = l.color;
      ctx.fillStyle = l.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach(([d, v], i) => (i ? ctx.lineTo(xOf(d), yOf(v)) : ctx.moveTo(xOf(d), yOf(v))));
      ctx.stroke();
      for (const [d, v] of pts) {
        ctx.beginPath();
        ctx.arc(xOf(d), yOf(v), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Legend
    ctx.textAlign = 'left';
    let x = left;
    for (const l of lines) {
      ctx.fillStyle = l.color;
      ctx.fillRect(x, 6, 10, 10);
      ctx.fillStyle = '#e6edf3';
      ctx.fillText(l.label, x + 15, 15);
      x += 15 + ctx.measureText(l.label).width + 18;
    }
  };
  useResize(ref, draw, [lines]);
  return <canvas ref={ref} class="chart" style={{ height: `${height}px` }} />;
}

// ------------------------------------------------------- workout profile

export function WorkoutChart({
  workout,
  ftpW,
  progressS,
  intensityPct = 100,
  height = 70,
}: {
  workout: Workout;
  ftpW: number;
  progressS?: number;
  intensityPct?: number;
  height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = () => {
    const c = ref.current;
    if (!c) return;
    const { ctx, w, h } = setupCanvas(c);
    const total = workout.steps.reduce((a, s) => a + s.durationS, 0) || 1;
    const scale = intensityPct / 100;
    let maxW = 0;
    for (const s of workout.steps) {
      if (s.kind === 'free') continue;
      maxW = Math.max(maxW, stepTarget(s, 0, ftpW)!, stepTarget(s, s.durationS, ftpW)!);
    }
    maxW = Math.max(maxW * scale, ftpW * 1.2) * 1.05;
    const yOf = (p: number) => h - (h * p) / maxW;
    let t0 = 0;
    for (const s of workout.steps) {
      const x0 = (w * t0) / total;
      const x1 = (w * (t0 + s.durationS)) / total;
      if (s.kind === 'free') {
        ctx.fillStyle = '#495057';
        ctx.fillRect(x0, h * 0.55, x1 - x0, h * 0.45);
      } else {
        const a = stepTarget(s, 0, ftpW)! * scale;
        const b = stepTarget(s, s.durationS, ftpW)! * scale;
        ctx.fillStyle = ZONE_COLOURS[powerZone((a + b) / 2 / ftpW)]!;
        ctx.beginPath();
        ctx.moveTo(x0, h);
        ctx.lineTo(x0, yOf(a));
        ctx.lineTo(x1, yOf(b));
        ctx.lineTo(x1, h);
        ctx.closePath();
        ctx.fill();
      }
      t0 += s.durationS;
    }
    // FTP line
    ctx.strokeStyle = '#ffffff55';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, yOf(ftpW));
    ctx.lineTo(w, yOf(ftpW));
    ctx.stroke();
    ctx.setLineDash([]);
    if (progressS != null) {
      const x = (w * Math.min(progressS, total)) / total;
      ctx.fillStyle = '#0d1117aa';
      ctx.fillRect(0, 0, x, h);
      ctx.fillStyle = '#f0b429';
      ctx.fillRect(x - 1, 0, 3, h);
    }
  };
  useResize(ref, draw, [workout, ftpW, Math.floor(progressS ?? -1), intensityPct]);
  return <canvas ref={ref} class="chart" style={{ height: `${height}px` }} />;
}
