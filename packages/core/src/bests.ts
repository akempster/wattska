/**
 * Personal bests that earn currency. Beating one pays once a day for each kind, by the rider's own
 * date, so stopping and starting or creeping up a watt at a time can't earn it over and over. The
 * server pays from the saved rides (exploration.ts); LiveBests says so during the ride.
 */
import type { CareerRide } from './career.ts';
import { peakHr } from './hr.ts';
import type { Sample } from './ride.ts';
import { clockS, powerCurve } from './stats.ts';

export type BestId = 'power-5' | 'power-60' | 'power-300' | 'power-1200' | 'max-hr';

interface BestKind {
  id: BestId;
  name: string;
  unit: 'W' | 'bpm';
  /** What beating it pays. Less for heart rate: it isn't something to chase. */
  pays: number;
  /** The effort is over once it's gone this long (s) without getting better. */
  settleS: number;
  of: (samples: readonly Sample[]) => number | null;
}

const power = (seconds: number, name: string, settleS: number): BestKind => ({
  id: `power-${seconds}` as BestId,
  name,
  unit: 'W',
  pays: 10,
  settleS,
  of: (s) => powerCurve(s.map((x) => x.powerW ?? 0), [seconds], clockS(s))[seconds] ?? null,
});

export const BEST_KINDS: readonly BestKind[] = [
  power(5, 'Best 5 seconds', 10),
  power(60, 'Best minute', 15),
  power(300, 'Best 5 minutes', 30),
  power(1200, 'Best 20 minutes', 30),
  { id: 'max-hr', name: 'Highest heart rate', unit: 'bpm', pays: 5, settleS: 20, of: (s) => peakHr(s.map((x) => x.heartRateBpm)) },
];

type Values = Partial<Record<BestId, number>>;
type Measured = Pick<CareerRide, 'curve' | 'facts'>;

/** A stored ride's own bests. */
function valuesOf(r: Measured): Values {
  const out: Values = {};
  for (const k of BEST_KINDS) {
    const v = k.id === 'max-hr' ? r.facts?.maxHrBpm : r.curve?.[k.id.slice('power-'.length)];
    if (v != null && v > 0) out[k.id] = v;
  }
  return out;
}

/** The rider's date at a moment: '2026-12-20'. */
const dayAt = (ms: number, tzMin = 0): string => new Date(ms + tzMin * 60_000).toISOString().slice(0, 10);

export interface BestBeaten {
  id: BestId;
  name: string;
  unit: 'W' | 'bpm';
  value: number;
  previous: number;
  /** Currency it pays: nothing the second time in a day. */
  amount: number;
}

/** The bests so far, and the day each last paid. Give it rides oldest first. */
export class BestLedger {
  private readonly best: Values = {};
  private readonly paid: Partial<Record<BestId, string>> = {};

  /** Beaten if it's better than before. The first of a kind has nothing to beat, so it only sets the mark. */
  set(id: BestId, value: number, day: string): BestBeaten | null {
    const k = BEST_KINDS.find((x) => x.id === id)!;
    const previous = this.best[id];
    if (previous != null && value <= previous) return null;
    this.best[id] = value;
    if (previous == null) return null;
    const amount = this.paid[id] === day ? 0 : k.pays;
    this.paid[id] = day;
    return { id, name: k.name, unit: k.unit, value, previous, amount };
  }

  ride(r: Measured & { startedAt: number; tzMin?: number }): BestBeaten[] {
    const day = dayAt(r.startedAt, r.tzMin);
    return Object.entries(valuesOf(r)).flatMap(([id, v]) => this.set(id as BestId, v, day) ?? []);
  }

  beats(id: BestId, value: number): boolean {
    return this.best[id] != null && value > this.best[id]!;
  }
}

/** Beaten again later in the same ride, it's only worth saying if it's this much better. */
const AGAIN = 1.05;

/** Bests as they're beaten during a ride: once the effort is over, so a sprint is one pop-up and not one a second. */
export class LiveBests {
  private readonly ledger = new BestLedger();
  private readonly said: Values = {};
  private readonly minCountedS: number;

  constructor(rides: readonly CareerRide[], minCountedS: number) {
    this.minCountedS = minCountedS;
    const dated = rides.flatMap((r) => (r.date ? [{ ...r, startedAt: Date.parse(r.date) }] : []));
    for (const r of dated.sort((a, b) => a.startedAt - b.startedAt)) this.ledger.ride(r);
  }

  /** `now`: the ride so far as the career sees it, from the same samples. */
  update(now: CareerRide, samples: readonly Sample[]): BestBeaten[] {
    if (samples.length < this.minCountedS) return [];
    const values = valuesOf(now);
    return BEST_KINDS.flatMap((k) => {
      const v = values[k.id];
      const said = this.said[k.id];
      if (v == null || !this.ledger.beats(k.id, v) || (said != null && v < said * AGAIN)) return [];
      if (k.of(samples.slice(0, -k.settleS)) !== v) return []; // still going
      this.said[k.id] = v;
      return this.ledger.set(k.id, v, dayAt(Date.parse(now.date!), now.tzMin)) ?? [];
    });
  }
}
