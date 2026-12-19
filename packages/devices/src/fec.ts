/**
 * ANT+ FE-C (Fitness Equipment Control) pages, as carried over Bluetooth by
 * Tacx trainers ("FE-C over BLE"). Each BLE packet is a complete ANT
 * message:
 *
 *   [0xA4 sync][len=9][msg id][channel][8-byte data page][xor checksum]
 *
 * Reference: ANT+ Device Profile – Fitness Equipment, rev 5.x.
 * Pure functions only, so they are unit-testable without hardware.
 */
import type { DeviceData } from './types.ts';

export const FEC_UUID = {
  SERVICE: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
  /** Trainer → app notifications. */
  RX: '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e',
  /** App → trainer writes. */
  TX: '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e',
} as const;

const SYNC = 0xa4;
const MSG_BROADCAST = 0x4e;
const MSG_ACKNOWLEDGED = 0x4f;
const CHANNEL = 0x05;

export const PAGE = {
  GENERAL_FE: 0x10,
  GENERAL_SETTINGS: 0x11,
  TRAINER_DATA: 0x19,
  TORQUE: 0x1a,
  BASIC_RESISTANCE: 0x30,
  TARGET_POWER: 0x31,
  WIND_RESISTANCE: 0x32,
  TRACK_RESISTANCE: 0x33,
  USER_CONFIG: 0x37,
  COMMAND_STATUS: 0x47,
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Wrap an 8-byte data page in an ANT acknowledged-data message. */
export function fecMessage(page: number[]): Uint8Array {
  if (page.length !== 8) throw new Error('FE-C page must be 8 bytes');
  const msg = [SYNC, 9, MSG_ACKNOWLEDGED, CHANNEL, ...page];
  let x = 0;
  for (const b of msg) x ^= b;
  return Uint8Array.from([...msg, x]);
}

/** Page 48: basic resistance, percent of maximum (0.5 % steps). */
export function fecBasicResistance(pct: number): Uint8Array {
  return fecMessage([PAGE.BASIC_RESISTANCE, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, clamp(Math.round(pct * 2), 0, 200)]);
}

/** Page 49: target power, 0.25 W units. */
export function fecTargetPower(watts: number): Uint8Array {
  const raw = clamp(Math.round(watts * 4), 0, 4000 * 4);
  return fecMessage([PAGE.TARGET_POWER, 0xff, 0xff, 0xff, 0xff, 0xff, raw & 0xff, (raw >> 8) & 0xff]);
}

/**
 * Page 50: wind resistance.
 * coefficient kg/m (0.01), wind speed km/h (offset 127), drafting factor (0.01).
 */
export function fecWindResistance(cwKgM: number, windMs = 0, drafting = 1): Uint8Array {
  const coef = clamp(Math.round(cwKgM * 100), 0, 186);
  const wind = clamp(Math.round(windMs * 3.6) + 127, 0, 254);
  const draft = clamp(Math.round(drafting * 100), 0, 100);
  return fecMessage([PAGE.WIND_RESISTANCE, 0xff, 0xff, 0xff, 0xff, coef, wind, draft]);
}

/**
 * Page 51: track resistance.
 * grade in 0.01 % with an offset of -200 %, Crr in units of 5×10⁻⁵.
 */
export function fecTrackResistance(grade: number, crr: number): Uint8Array {
  const g = clamp(Math.round((grade * 100 + 200) * 100), 0, 40000);
  const c = clamp(Math.round(crr / 5e-5), 0, 254);
  return fecMessage([PAGE.TRACK_RESISTANCE, 0xff, 0xff, 0xff, 0xff, g & 0xff, (g >> 8) & 0xff, c]);
}

/** The wheel the trainer is told to base its speed on (a Neo 2T does: checked against a ride). */
export const FEC_WHEEL_DIAMETER_M = 0.7;

/**
 * Page 55: user configuration. Rider weight 0.01 kg, bike weight 0.05 kg
 * (12-bit), wheel diameter 0.01 m. Gear ratio left invalid.
 */
export function fecUserConfig(riderKg: number, bikeKg: number, wheelDiameterM = FEC_WHEEL_DIAMETER_M): Uint8Array {
  const user = clamp(Math.round(riderKg * 100), 0, 0xfffe);
  const bike = clamp(Math.round(bikeKg / 0.05), 0, 0xffe);
  const wheel = clamp(Math.round(wheelDiameterM * 100), 0, 254);
  return fecMessage([
    PAGE.USER_CONFIG,
    user & 0xff,
    (user >> 8) & 0xff,
    0xff,
    0x0f | ((bike & 0x0f) << 4), // wheel offset invalid (0xF) | bike weight LSN
    (bike >> 4) & 0xff,
    wheel,
    0x00,
  ]);
}

export interface FecPage {
  page: number;
  data: Uint8Array; // 8 bytes, data[0] = page number
}

/** Extract the data page from an ANT message; null if it isn't one. */
export function fecUnwrap(dv: DataView): FecPage | null {
  if (dv.byteLength < 13 || dv.getUint8(0) !== SYNC) return null;
  const id = dv.getUint8(2);
  if (id !== MSG_BROADCAST && id !== MSG_ACKNOWLEDGED && id !== 0x50) return null;
  const data = new Uint8Array(dv.buffer, dv.byteOffset + 4, 8);
  return { page: data[0]!, data: Uint8Array.from(data) };
}

/** Decode the pages we care about into device data. */
export function fecDecode(p: FecPage): DeviceData {
  const d = p.data;
  switch (p.page) {
    case PAGE.GENERAL_FE: {
      const out: DeviceData = {};
      const speedMs = (d[4]! | (d[5]! << 8)) / 1000;
      if (d[4] !== 0xff || d[5] !== 0xff) out.speedKmh = +(speedMs * 3.6).toFixed(2);
      if (d[6] !== 0xff && d[6]! > 0) out.heartRateBpm = d[6];
      return out;
    }
    case PAGE.TRAINER_DATA: {
      const out: DeviceData = {};
      if (d[2] !== 0xff) out.cadenceRpm = d[2];
      const power = d[5]! | ((d[6]! & 0x0f) << 8);
      if (power !== 0xfff) out.powerW = power;
      return out;
    }
    default:
      return {};
  }
}

/** Page 71 command status: which command the trainer last received and its result. */
export function fecCommandStatus(p: FecPage): { lastCommand: number; status: string } | null {
  if (p.page !== PAGE.COMMAND_STATUS) return null;
  const status = ['pass', 'fail', 'not supported', 'rejected', 'pending'][p.data[3]!] ?? 'uninitialised';
  return { lastCommand: p.data[1]!, status };
}

/** Build a broadcast message (for tests and the simulator). */
export function fecBroadcast(page: number[]): DataView {
  const msg = [SYNC, 9, MSG_BROADCAST, CHANNEL, ...page];
  let x = 0;
  for (const b of msg) x ^= b;
  return new DataView(Uint8Array.from([...msg, x]).buffer);
}
