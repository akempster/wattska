import { normaliseLook, type LookChoice } from './looks.ts';

/**
 * Rider and bike parameters used by the physics model.
 *
 * Real values are personal data: they live in the server's data volume (or
 * the client's local cache), never in the repository. The defaults below are
 * a generic placeholder rider.
 */
export interface RiderProfile {
  /** Display name, optional. */
  name?: string;
  riderMassKg: number;
  bikeMassKg: number;
  heightCm: number;
  /** Functional threshold power, if known. Used for zones and ERG defaults. */
  ftpW?: number;
  /** Highest heart rate (bpm), if known. Used for heart-rate zones. Set by the rider, or from a ride peak they approved. */
  maxHrBpm?: number;
  /** A ride peak the rider turned down: higher peaks are still offered, this one and lower aren't. */
  maxHrDeclinedBpm?: number;
  /** Jersey colour of the rider in the 3D view (#rrggbb). */
  jerseyColour?: string;
  /** What the rider picked at the bike shops (looks.ts). */
  look?: LookChoice;
  /** Override the estimated drag area (m²). */
  cdaM2?: number;
  /** Rolling resistance coefficient. */
  crr: number;
  /** Chainring teeth on the trainer bike (used by the simulator and gear estimate). */
  chainrings: number[];
  /** Cassette cogs, smallest first. */
  cassette: number[];
  /** Wheel circumference in metres (virtual; direct-drive trainers have no wheel). */
  wheelCircumferenceM: number;
  /**
   * 'virtual': one fixed physical gear (e.g. the Zwift Cog) and app gears shifted with the Click or keys.
   * 'real': the bike's own gears do the work, as on a normal cassette.
   */
  shifting: 'virtual' | 'real';
  /** Teeth on the trainer's single cog when shifting is virtual (the physical gear is chainrings[0] × this). */
  cogTeeth: number;
}

/** The rider's jersey colour when none is chosen (the app's gold). */
export const DEFAULT_JERSEY_COLOUR = '#f0b429';

export const DEFAULT_PROFILE: RiderProfile = {
  riderMassKg: 75,
  bikeMassKg: 9,
  heightCm: 175,
  crr: 0.004,
  chainrings: [50, 34],
  cassette: [11, 12, 13, 14, 15, 17, 19, 21, 23, 25, 28],
  wheelCircumferenceM: 2.105,
  shifting: 'real',
  cogTeeth: 14,
};

/** Merge a partial profile over the defaults, ignoring invalid numbers. */
export function normaliseProfile(p: Partial<RiderProfile> | null | undefined): RiderProfile {
  const out: RiderProfile = { ...DEFAULT_PROFILE };
  if (!p) return out;
  const num = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
  out.name = typeof p.name === 'string' ? p.name.slice(0, 60) : undefined;
  out.riderMassKg = num(p.riderMassKg, 20, 300) ?? out.riderMassKg;
  out.bikeMassKg = num(p.bikeMassKg, 3, 40) ?? out.bikeMassKg;
  out.heightCm = num(p.heightCm, 100, 230) ?? out.heightCm;
  out.ftpW = num(p.ftpW, 50, 700);
  out.maxHrBpm = num(p.maxHrBpm, 120, 230);
  out.maxHrDeclinedBpm = num(p.maxHrDeclinedBpm, 40, 230);
  out.jerseyColour = typeof p.jerseyColour === 'string' && /^#[0-9a-f]{6}$/i.test(p.jerseyColour) ? p.jerseyColour.toLowerCase() : undefined;
  out.look = normaliseLook(p.look);
  out.cdaM2 = num(p.cdaM2, 0.15, 0.8);
  out.crr = num(p.crr, 0.001, 0.02) ?? out.crr;
  out.wheelCircumferenceM = num(p.wheelCircumferenceM, 1.5, 2.5) ?? out.wheelCircumferenceM;
  const teeth = (a: unknown) =>
    Array.isArray(a) && a.length > 0 && a.length <= 14 && a.every((t) => Number.isInteger(t) && t >= 9 && t <= 60)
      ? (a as number[])
      : undefined;
  out.chainrings = teeth(p.chainrings) ?? out.chainrings;
  out.shifting = p.shifting === 'virtual' ? 'virtual' : 'real';
  out.cogTeeth = Number.isInteger(p.cogTeeth) && p.cogTeeth! >= 9 && p.cogTeeth! <= 40 ? p.cogTeeth! : out.cogTeeth;
  out.cassette = teeth(p.cassette) ?? out.cassette;
  return out;
}

/**
 * Frontal area estimate (Bassett et al. 1999) times a drag coefficient for
 * riding on the hoods. Gives roughly 0.30–0.40 m² for typical riders.
 */
export function estimateCdA(heightCm: number, riderMassKg: number): number {
  const area = 0.0293 * Math.pow(heightCm / 100, 0.725) * Math.pow(riderMassKg, 0.425) + 0.0604;
  return +(area * 0.95).toFixed(3);
}

export function effectiveCdA(p: RiderProfile): number {
  return p.cdaM2 ?? estimateCdA(p.heightCm, p.riderMassKg);
}

export function totalMassKg(p: RiderProfile): number {
  return p.riderMassKg + p.bikeMassKg;
}

/** Physical gear ratio when shifting is virtual: front ring over the single cog. */
export function physicalRatio(p: RiderProfile): number {
  return (p.chainrings[0] ?? 50) / p.cogTeeth;
}

/**
 * Heart-rate zone with a decimal, e.g. 3.7 = 70 % of the way through zone 3:
 * five zones of 10 % of max HR from 50 % (the usual Garmin split). 1.0 at or
 * below 50 %, at most 5.9.
 */
export function hrZone(bpm: number | null | undefined, maxHrBpm: number | null | undefined): number | null {
  if (bpm == null || !maxHrBpm) return null;
  const z = 1 + ((bpm / maxHrBpm) * 100 - 50) / 10;
  return Math.floor(Math.max(1, Math.min(5.9, z)) * 10) / 10;
}
