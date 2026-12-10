/**
 * Virtual shifting for a fixed physical gear (e.g. the Zwift Cog).
 *
 * The rider's power still drives the game speed through the physics model;
 * gears only change how the pedals feel. The trainer simulates a road itself
 * (FE-C track resistance / FTMS sim): it sees its flywheel turning at the
 * physical gear's speed and applies the force for the grade we send. So we
 * send the grade at which that force, at the trainer's speed, gives the same
 * pedal torque as the real road would in the chosen virtual gear:
 *
 *   crank torque ∝ wheel force × gear ratio
 *   ⇒ F_trainer(v_t, g_sent) = F_road(v, g_road) × r_virtual / r_physical
 *   with v_t = v × r_physical / r_virtual (same cadence).
 *
 * This is the "grade scaling" strategy. It works on any trainer with a sim
 * mode; its limit is the trainer's own grade range (the Neo: about −5…+25 %).
 */
import { G, resistiveForce, type PhysicsParams } from './physics.ts';

/**
 * 24 gears from very easy to very hard, spaced evenly in ratio (~10.5 % apart).
 * The top gear is taller than a road bike's (about 53×11 ≈ 4.8): with 5.5 at
 * the top, riders hit gear 24 early on descents and spun out. 7.5 carries
 * about 80 km/h at 85 rpm.
 */
export const VIRTUAL_GEARS: readonly number[] = (() => {
  const lo = 0.75;
  const hi = 7.5;
  const n = 24;
  return Array.from({ length: n }, (_, i) => +(lo * Math.pow(hi / lo, i / (n - 1))).toFixed(3));
})();

export const GEAR_COUNT = VIRTUAL_GEARS.length;
/** Starting gear (1-based): ratio ~2.3 (about 50×22), ~24 km/h at 85 rpm. */
export const DEFAULT_GEAR = 12;

/** Gear number (1-based) → ratio (wheel turns per crank turn). */
export function gearRatio(gear: number): number {
  return VIRTUAL_GEARS[Math.min(GEAR_COUNT, Math.max(1, Math.round(gear))) - 1]!;
}

export function clampGear(gear: number): number {
  return Math.min(GEAR_COUNT, Math.max(1, Math.round(gear)));
}

/** Cadence (rpm) for a road speed in a gear. */
export function cadenceFor(speedMs: number, ratio: number, wheelCircumferenceM: number): number {
  return (speedMs / (ratio * wheelCircumferenceM)) * 60;
}

export interface ShiftInput {
  /** Road grade after the difficulty setting (fraction). */
  grade: number;
  /** Game speed (m/s). */
  speedMs: number;
  virtualRatio: number;
  physicalRatio: number;
  phys: PhysicsParams;
}

/**
 * Grade to send to a sim-mode trainer so that, in its physical gear, the
 * pedals feel like `virtualRatio` on the real road. The trainer is assumed
 * to use the same mass, Crr and wind coefficient we send it.
 */
export function shiftedGrade(i: ShiftInput): number {
  const { phys } = i;
  const k = i.virtualRatio / i.physicalRatio;
  const vTrainer = i.speedMs / k;
  const want = resistiveForce(i.speedMs, i.grade, phys) * k;
  const cw = 0.5 * phys.rho * phys.cdaM2;
  const mg = phys.massKg * G;
  const rolling = vTrainer > 0.01 ? mg * phys.crr : 0;
  const grade = (want - rolling - cw * vTrainer * vTrainer) / mg;
  return Number.isFinite(grade) ? grade : i.grade;
}
