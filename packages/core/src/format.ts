/** Display helpers (metric, UK English). */

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  const ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function fmtKm(m: number, digits = 2): string {
  return (m / 1000).toFixed(digits);
}

export function fmtKmh(ms: number): string {
  return (ms * 3.6).toFixed(1);
}

export function fmtGrade(g: number): string {
  const pct = g * 100;
  return `${pct >= 0 ? '' : '−'}${Math.abs(pct).toFixed(1)}`;
}
