/**
 * Achievements and levels as they're earned, during the ride. It runs the same rules as the server
 * (career.ts) over the stored rides plus the ride so far. The server still has the last word: it works
 * them out again when the ride is saved, so nothing shown here is awarded, or awarded twice.
 */
import { ACHIEVEMENTS, computeCareer, levelFor, rideFacts, TIER_XP, type CareerRide, type Tier } from './career.ts';
import type { Sample } from './ride.ts';
import { powerCurve } from './stats.ts';

/** What the rider has done before this ride, from the server. */
export interface CareerSoFar {
  rides: CareerRide[];
  /** FTP the effort bonus goes by, if known. */
  ftpW: number | null;
  /** Shorter than this (s) and a ride doesn't count. */
  minCountedS: number;
}

/** Something to celebrate on the ride screen. */
export type RideNote =
  | { kind: 'achievement'; id: string; name: string; description: string; tier: Tier; xp: number; test?: boolean }
  | { kind: 'level'; level: number; test?: boolean };

/** A ride's samples (one a second) as the career sees the stored ride. */
export function careerRideOf(id: string, startedAt: number, samples: readonly Sample[], ftpW: number | null): CareerRide {
  const power = samples.map((s) => s.powerW);
  let ascentM = 0;
  let work = 0;
  for (let i = 0; i < samples.length; i++) {
    if (i) ascentM += Math.max(0, samples[i]!.altitudeM - samples[i - 1]!.altitudeM);
    work += power[i] ?? 0;
  }
  return {
    id,
    date: new Date(startedAt).toISOString(),
    distanceM: samples.at(-1)?.distanceM ?? 0,
    movingS: samples.length,
    ascentM,
    workKj: Math.floor(work / 1000),
    curve: powerCurve(power.map((w) => w ?? 0), [5, 60, 300, 1200]),
    facts: rideFacts(
      {
        t: samples.map((_, i) => i),
        speedMs: samples.map((s) => s.speedMs),
        distanceM: samples.map((s) => s.distanceM),
        power,
        heartRate: samples.map((s) => s.heartRateBpm),
      },
      ftpW,
    ),
  };
}

/** Earned by finishing a ride, so they wait for the finish screen. */
const AT_THE_END = new Set(ACHIEVEMENTS.filter((a) => a.atEnd).map((a) => a.id));

export class LiveCareer {
  private readonly had: Set<string>;
  private level: number;
  private readonly soFar: CareerSoFar;

  constructor(soFar: CareerSoFar) {
    this.soFar = soFar;
    const before = computeCareer(soFar.rides);
    this.had = new Set(before.achievements.filter((a) => a.unlocked).map((a) => a.id));
    this.level = before.level.n;
  }

  /** What the ride so far has newly earned since the last call. Nothing until it's long enough to count. */
  update(ride: CareerRide): RideNote[] {
    if (ride.movingS < this.soFar.minCountedS) return [];
    const now = computeCareer([...this.soFar.rides, ride]);
    const out: RideNote[] = [];
    let xp = now.level.xp;
    for (const a of now.achievements) {
      if (!a.unlocked || this.had.has(a.id)) continue;
      if (AT_THE_END.has(a.id)) {
        xp -= TIER_XP[a.tier];
        continue;
      }
      this.had.add(a.id);
      out.push({ kind: 'achievement', id: a.id, name: a.name, description: a.description, tier: a.tier, xp: a.xp });
    }
    const n = levelFor(xp).n;
    if (n > this.level) out.push({ kind: 'level', level: (this.level = n) });
    return out;
  }
}
