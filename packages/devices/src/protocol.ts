/**
 * Pure byte-level encoders/decoders for Bluetooth fitness profiles.
 * No Web Bluetooth here, so everything is unit-testable in Node and shared
 * by the real devices, the simulator and trace replay.
 *
 * References: Bluetooth SIG FTMS 1.0, HRS 1.0, CSCS 1.0.
 */
import type { DeviceData } from './types.ts';

export const UUID = {
  FTMS: 0x1826,
  INDOOR_BIKE_DATA: 0x2ad2,
  FTMS_CONTROL_POINT: 0x2ad9,
  FTMS_STATUS: 0x2ada,
  FTMS_FEATURE: 0x2acc,
  TRAINING_STATUS: 0x2ad3,
  SUPPORTED_RESISTANCE_RANGE: 0x2ad6,
  SUPPORTED_POWER_RANGE: 0x2ad8,
  HEART_RATE: 0x180d,
  HEART_RATE_MEASUREMENT: 0x2a37,
  CSC: 0x1816,
  CSC_MEASUREMENT: 0x2a5b,
  CYCLING_POWER: 0x1818,
  CYCLING_POWER_MEASUREMENT: 0x2a63,
  DEVICE_INFO: 0x180a,
  BATTERY: 0x180f,
  /** Tacx FE-C over BLE (not used yet; requested so traces can include it). */
  TACX_FEC: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
} as const;

// ------------------------------------------------------------ Indoor Bike Data

/**
 * Parse an FTMS Indoor Bike Data notification. Note bit 0 is inverted:
 * when "More Data" is 0, Instantaneous Speed IS present.
 */
export function parseIndoorBikeData(dv: DataView): DeviceData {
  let o = 0;
  const flags = dv.getUint16(o, true);
  o += 2;
  const out: DeviceData = {};
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  if (!has(0)) {
    out.speedKmh = dv.getUint16(o, true) / 100;
    o += 2;
  }
  if (has(1)) o += 2; // average speed
  if (has(2)) {
    out.cadenceRpm = dv.getUint16(o, true) / 2;
    o += 2;
  }
  if (has(3)) o += 2; // average cadence
  if (has(4)) {
    out.distanceM = dv.getUint16(o, true) | (dv.getUint8(o + 2) << 16);
    o += 3;
  }
  if (has(5)) {
    out.resistance = dv.getInt16(o, true);
    o += 2;
  }
  if (has(6)) {
    out.powerW = dv.getInt16(o, true);
    o += 2;
  }
  if (has(7)) o += 2; // average power
  if (has(8)) o += 5; // expended energy: total u16, per hour u16, per minute u8
  if (has(9)) {
    const hr = dv.getUint8(o);
    if (hr > 0) out.heartRateBpm = hr;
    o += 1;
  }
  // bits 10–12 (MET, elapsed, remaining) not needed.
  return out;
}

export interface IndoorBikeFields {
  speedKmh?: number;
  cadenceRpm?: number;
  distanceM?: number;
  powerW?: number;
  heartRateBpm?: number;
}

/** Encode Indoor Bike Data (used by the simulator and tests). */
export function encodeIndoorBikeData(f: IndoorBikeFields): DataView {
  const bytes: number[] = [];
  let flags = 0;
  const u16 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff);
  if (f.speedKmh != null) u16(Math.round(f.speedKmh * 100));
  else flags |= 1;
  if (f.cadenceRpm != null) {
    flags |= 1 << 2;
    u16(Math.round(f.cadenceRpm * 2));
  }
  if (f.distanceM != null) {
    flags |= 1 << 4;
    const d = Math.round(f.distanceM) & 0xffffff;
    bytes.push(d & 0xff, (d >> 8) & 0xff, (d >> 16) & 0xff);
  }
  if (f.powerW != null) {
    flags |= 1 << 6;
    u16(Math.round(f.powerW) & 0xffff);
  }
  if (f.heartRateBpm != null) {
    flags |= 1 << 9;
    bytes.push(Math.round(f.heartRateBpm) & 0xff);
  }
  const buf = new Uint8Array(2 + bytes.length);
  buf[0] = flags & 0xff;
  buf[1] = (flags >> 8) & 0xff;
  buf.set(bytes, 2);
  return new DataView(buf.buffer);
}

// --------------------------------------------------------- FTMS control point

export const CP = {
  REQUEST_CONTROL: 0x00,
  RESET: 0x01,
  SET_TARGET_RESISTANCE: 0x04,
  SET_TARGET_POWER: 0x05,
  START_RESUME: 0x07,
  STOP_PAUSE: 0x08,
  SET_SIM_PARAMS: 0x11,
  RESPONSE: 0x80,
} as const;

export const CP_RESULT: Record<number, string> = {
  1: 'success',
  2: 'op code not supported',
  3: 'invalid parameter',
  4: 'operation failed',
  5: 'control not permitted',
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function cpRequestControl(): Uint8Array {
  return Uint8Array.of(CP.REQUEST_CONTROL);
}
export function cpStartResume(): Uint8Array {
  return Uint8Array.of(CP.START_RESUME);
}
export function cpReset(): Uint8Array {
  return Uint8Array.of(CP.RESET);
}

/** Set target power, watts (sint16, 1 W). */
export function cpTargetPower(watts: number): Uint8Array {
  const w = clamp(Math.round(watts), 0, 4000);
  return Uint8Array.of(CP.SET_TARGET_POWER, w & 0xff, (w >> 8) & 0xff);
}

/** Set target resistance level (uint8, resolution 0.1, unitless). */
export function cpTargetResistance(level: number): Uint8Array {
  const raw = clamp(Math.round(level * 10), 0, 255);
  return Uint8Array.of(CP.SET_TARGET_RESISTANCE, raw);
}

/**
 * Indoor bike simulation parameters:
 *  wind speed sint16 0.001 m/s, grade sint16 0.01 %, crr uint8 0.0001, cw uint8 0.01 kg/m.
 */
export function cpSimParams(p: { windMs: number; grade: number; crr: number; cw: number }): Uint8Array {
  const wind = clamp(Math.round(p.windMs * 1000), -32768, 32767);
  const grade = clamp(Math.round(p.grade * 100 * 100), -32768, 32767);
  const crr = clamp(Math.round(p.crr * 10000), 0, 255);
  const cw = clamp(Math.round(p.cw * 100), 0, 255);
  return Uint8Array.of(CP.SET_SIM_PARAMS, wind & 0xff, (wind >> 8) & 0xff, grade & 0xff, (grade >> 8) & 0xff, crr, cw);
}

export interface CpResponse {
  requestOp: number;
  result: number;
  ok: boolean;
  text: string;
}

export function parseCpResponse(dv: DataView): CpResponse | null {
  if (dv.byteLength < 3 || dv.getUint8(0) !== CP.RESPONSE) return null;
  const requestOp = dv.getUint8(1);
  const result = dv.getUint8(2);
  return { requestOp, result, ok: result === 1, text: CP_RESULT[result] ?? `result ${result}` };
}

export const STATUS_TEXT: Record<number, string> = {
  0x01: 'reset',
  0x02: 'stopped/paused by user',
  0x03: 'stopped by safety key',
  0x04: 'started/resumed by user',
  0x05: 'target speed changed',
  0x06: 'target incline changed',
  0x07: 'target resistance changed',
  0x08: 'target power changed',
  0x12: 'simulation parameters changed',
  0x13: 'wheel circumference changed',
  0x14: 'spin down status',
  0x15: 'target cadence changed',
  0xff: 'control permission lost',
};

/** FTMS feature characteristic → capabilities. */
export function parseFtmsFeature(dv: DataView): { erg: boolean; sim: boolean; resistance: boolean } {
  const target = dv.byteLength >= 8 ? dv.getUint32(4, true) : 0;
  return {
    resistance: (target & (1 << 2)) !== 0,
    erg: (target & (1 << 3)) !== 0,
    sim: (target & (1 << 13)) !== 0,
  };
}

/** Supported power/resistance range: min, max, increment (sint16/sint16/uint16). */
export function parseRange(dv: DataView, scale = 1): { min: number; max: number; step: number } {
  return { min: dv.getInt16(0, true) * scale, max: dv.getInt16(2, true) * scale, step: dv.getUint16(4, true) * scale };
}

// ------------------------------------------------------------------ Heart rate

export function parseHeartRate(dv: DataView): DeviceData {
  const flags = dv.getUint8(0);
  const bpm = flags & 1 ? dv.getUint16(1, true) : dv.getUint8(1);
  return bpm > 0 ? { heartRateBpm: bpm } : {};
}

// ---------------------------------------------------- Cycling speed & cadence

/** Stateful CSC decoder: cadence from crank revolutions between notifications. */
export class CscDecoder {
  private lastRevs: number | null = null;
  private lastTime = 0;
  private lastChangeAt = 0;
  private cadence = 0;

  /** `nowMs` is the receive time, used to zero cadence when the crank stops. */
  parse(dv: DataView, nowMs: number): DeviceData {
    const flags = dv.getUint8(0);
    let o = 1;
    if (flags & 1) o += 6; // wheel revs u32 + event time u16 (unused on a direct-drive trainer)
    if (!(flags & 2)) return {};
    const revs = dv.getUint16(o, true);
    const time = dv.getUint16(o + 2, true); // 1/1024 s
    if (this.lastRevs != null) {
      const dRevs = (revs - this.lastRevs + 0x10000) & 0xffff;
      const dT = ((time - this.lastTime + 0x10000) & 0xffff) / 1024;
      if (dRevs > 0 && dT > 0) {
        const rpm = (dRevs / dT) * 60;
        if (rpm < 250) this.cadence = rpm;
        this.lastChangeAt = nowMs;
      } else if (nowMs - this.lastChangeAt > 3000) {
        this.cadence = 0;
      }
    } else {
      this.lastChangeAt = nowMs;
    }
    this.lastRevs = revs;
    this.lastTime = time;
    return { cadenceRpm: Math.round(this.cadence) };
  }
}

// ------------------------------------------------------------------- helpers

export function toHex(dv: DataView | Uint8Array): string {
  const u8 = dv instanceof Uint8Array ? dv : new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
  return Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): DataView {
  const u8 = new Uint8Array(hex.length / 2);
  for (let i = 0; i < u8.length; i++) u8[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return new DataView(u8.buffer);
}
