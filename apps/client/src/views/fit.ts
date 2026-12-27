/** Small sums that keep charts and labels tidy, apart from the drawing so they can be tested. */

/**
 * The bottom and top of a chart's scale: the values with a little room round
 * them. The room never takes the scale below 0 when no value is below it, as
 * nobody rides at −2 km/h.
 */
export function valueScale(values: readonly (number | null)[], zero = false): { lo: number; hi: number } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v == null) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (!Number.isFinite(lo)) return { lo: 0, hi: 1 };
  if (Math.abs(lo) < 1e-6) lo = 0; // a smoothed stop can come out a hair below 0
  if (zero) lo = Math.min(0, lo);
  if (hi - lo < 1) hi = lo + 1;
  const pad = (hi - lo) * 0.08;
  const floor = zero ? lo : lo - pad;
  return { lo: lo >= 0 ? Math.max(0, floor) : floor, hi: hi + pad };
}

/** A box on the canvas, in pixels: y grows downwards. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** How far up `box` has to move to clear everything in `others`, with `gap` pixels between. */
export function liftClear(box: Box, others: readonly Box[], gap = 3): number {
  let lift = 0;
  // From the lowest sign up, so moving clear of one never lands on one already passed.
  for (const o of [...others].sort((a, b) => b.y1 - a.y1)) {
    if (box.x1 + gap <= o.x0 || box.x0 - gap >= o.x1) continue;
    if (box.y1 - lift + gap <= o.y0 || box.y0 - lift - gap >= o.y1) continue;
    lift = box.y1 + gap - o.y0;
  }
  return lift;
}
