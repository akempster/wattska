/**
 * Which real gear the bike is in, worked out from cadence and the trainer's own speed.
 *
 * Their ratio is the gear ratio, give or take a few percent, but that alone doesn't name the gear:
 * 50×19 and 34×13 differ by half a percent. So every gear is kept as a candidate with a
 * probability, and the way riders shift helps to tell them apart: mostly not at all, mostly to the
 * next cog, now and then to the other ring. Until one gear stands out only the ratio is given.
 */
export interface RealGear {
  /** Chainring over cog. */
  ratio: number;
  /** Teeth, once one gear stands out (null: only the ratio is known). */
  ring: number | null;
  cog: number | null;
}

/** Spread of a reading's ratio round the true one (as a fraction); from a Neo 2T ride, 18 Dec 2026. */
const SPREAD = 0.03;
/** Readings a second apart lean the same way, so each counts for this much of an independent one. */
const WEIGHT = 0.5;
/** A reading can be plain wrong (mid-shift, a stale cadence): no gear is ruled out by one. */
const STRAY = 0.02;
/** Chance per reading of a shift along the cassette, and to another ring. */
const COG_SHIFT = 0.03;
const RING_SHIFT = 0.01;
/** How probable a gear must be to be named. */
const SURE = 0.8;
/** Below these the chain isn't clearly driving the trainer, so speed says nothing about the gear. */
const MIN_CADENCE = 35;
const MIN_POWER_W = 20;
const MIN_SPEED_KMH = 4;
const EVERY_MS = 900;
/** How long the last gear stays up while coasting: it may have been shifted since. */
const HOLD_MS = 10_000;

export class GearEstimator {
  private gears: { ring: number; cog: number; ringAt: number; cogAt: number; ratio: number }[];
  private p: number[];
  private moves: number[][];
  private at = -Infinity;

  constructor(chainrings: readonly number[], cassette: readonly number[]) {
    const rings = [...new Set(chainrings)].sort((a, b) => a - b);
    const cogs = [...new Set(cassette)].sort((a, b) => a - b);
    this.gears = rings.flatMap((ring, ringAt) => cogs.map((cog, cogAt) => ({ ring, cog, ringAt, cogAt, ratio: ring / cog })));
    this.p = this.gears.map(() => 1 / this.gears.length);
    // Chance of going from each gear to each other, per reading.
    this.moves = this.gears.map((a) => {
      const w = this.gears.map((b) => {
        const step = Math.abs(a.cogAt - b.cogAt);
        if (a.ringAt !== b.ringAt) return RING_SHIFT * Math.pow(0.5, step);
        return step ? COG_SHIFT * Math.pow(0.35, step - 1) : 1;
      });
      const sum = w.reduce((x, y) => x + y, 0);
      return w.map((x) => x / sum);
    });
  }

  /** One reading; `wheelM` is the wheel circumference the trainer's speed is based on. */
  push(r: { speedKmh: number; cadenceRpm: number | null; powerW: number | null }, wheelM: number, now: number): void {
    if (now - this.at < EVERY_MS || r.cadenceRpm == null || r.powerW == null) return;
    if (r.cadenceRpm < MIN_CADENCE || r.powerW < MIN_POWER_W || r.speedKmh < MIN_SPEED_KMH) return;
    this.at = now;
    const ratio = r.speedKmh / 3.6 / wheelM / (r.cadenceRpm / 60);
    const next = this.gears.map((g, j) => {
      let before = 0;
      for (let i = 0; i < this.p.length; i++) before += this.p[i]! * this.moves[i]![j]!;
      const off = Math.log(ratio / g.ratio) / SPREAD;
      return before * Math.pow(Math.exp(-0.5 * off * off) + STRAY, WEIGHT);
    });
    const sum = next.reduce((a, b) => a + b, 0);
    this.p = next.map((x) => x / sum);
  }

  /** The gear now, or null when there has been nothing to go on for a while. */
  current(now: number): RealGear | null {
    if (now - this.at > HOLD_MS) return null;
    let best = 0;
    for (let i = 1; i < this.p.length; i++) if (this.p[i]! > this.p[best]!) best = i;
    const g = this.gears[best]!;
    const sure = this.p[best]! >= SURE;
    // Unsure between gears: the ratio they share, not a guess at one of them.
    const near = this.gears.reduce((a, x, i) => a + this.p[i]! * Math.log(x.ratio), 0);
    return { ratio: Math.round((sure ? g.ratio : Math.exp(near)) * 100) / 100, ring: sure ? g.ring : null, cog: sure ? g.cog : null };
  }
}
