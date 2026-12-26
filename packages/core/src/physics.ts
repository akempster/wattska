/**
 * Road-cycling speed model. Game speed always comes from this model and the
 * rider's power, never from the trainer's own speed reading, so routes,
 * ghosts and (later) virtual shifting behave the same on any trainer.
 *
 *   P = (m·g·Crr·cosθ + m·g·sinθ + ½·ρ·CdA·(v + w)²)·v + m_eff·a·v
 *
 * P is the power at the back wheel, which is what a direct-drive trainer measures: the chain has
 * already taken its share, so none is taken off here.
 */

export const G = 9.80665;

export interface PhysicsParams {
  massKg: number;
  cdaM2: number;
  crr: number;
  /** Air density kg/m³. */
  rho: number;
  /** Extra effective mass for rotating wheels (kg). */
  rotatingMassKg: number;
  /** Headwind m/s (positive = into the rider). */
  windMs: number;
}

export const DEFAULT_PHYSICS: Omit<PhysicsParams, 'massKg' | 'cdaM2' | 'crr'> = {
  rho: 1.225,
  rotatingMassKg: 1.2,
  windMs: 0,
};

/** Grade as a fraction (0.05 = 5%) to angle. */
const angle = (grade: number) => Math.atan(grade);

/** Sum of resistive forces (N) at speed v (m/s) on a grade (fraction). */
export function resistiveForce(v: number, grade: number, p: PhysicsParams): number {
  const th = angle(grade);
  const gravity = p.massKg * G * Math.sin(th);
  const rolling = v > 0.01 ? p.massKg * G * p.crr * Math.cos(th) : 0;
  const airV = v + p.windMs;
  const aero = 0.5 * p.rho * p.cdaM2 * airV * Math.abs(airV);
  return gravity + rolling + aero;
}

/** Power (W) at the back wheel needed to hold speed v on a grade. */
export function powerForSpeed(v: number, grade: number, p: PhysicsParams): number {
  return Math.max(0, resistiveForce(v, grade, p) * v);
}

/** Steady-state speed (m/s) for a given power and grade, found by bisection. */
export function steadySpeed(powerW: number, grade: number, p: PhysicsParams): number {
  let lo = 0;
  let hi = 40;
  // Coasting downhill: find where gravity balances drag.
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const net = powerW - resistiveForce(mid, grade, p) * mid;
    if (net > 0) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Advance speed by dt seconds. Uses a minimum speed in the drive-force term so
 * that starting from standstill does not produce infinite force.
 */
export function stepSpeed(v: number, powerW: number, grade: number, dt: number, p: PhysicsParams): number {
  const vForDrive = Math.max(v, 1.0);
  const drive = powerW / vForDrive;
  const net = drive - resistiveForce(v, grade, p);
  const a = net / (p.massKg + p.rotatingMassKg);
  const next = v + a * dt;
  return next < 0 ? 0 : Math.min(next, 30);
}

/** Integrate with sub-steps for stability at low tick rates. */
export function advance(v: number, powerW: number, grade: number, dt: number, p: PhysicsParams): number {
  const steps = Math.max(1, Math.ceil(dt / 0.05));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) v = stepSpeed(v, powerW, grade, h, p);
  return v;
}
