import { describe, expect, it } from 'vitest';
import {
  fecBasicResistance,
  fecBroadcast,
  fecCommandStatus,
  fecDecode,
  fecTargetPower,
  fecTrackResistance,
  fecUnwrap,
  fecUserConfig,
  fecWindResistance,
  toHex,
} from '../src/index.ts';

const xorOk = (b: Uint8Array) => b.slice(0, -1).reduce((a, x) => a ^ x, 0) === b[b.length - 1];

describe('FE-C over BLE', () => {
  it('wraps pages as ANT acknowledged messages with a checksum', () => {
    const m = fecTargetPower(250);
    expect(m.length).toBe(13);
    expect(Array.from(m.slice(0, 5))).toEqual([0xa4, 9, 0x4f, 5, 0x31]);
    expect(xorOk(m)).toBe(true);
    // 250 W × 4 = 1000 = 0x03E8 little-endian in bytes 6–7 of the page
    expect(toHex(m.slice(10, 12))).toBe('e803');
  });

  it('encodes track resistance with the -200 % offset and Crr units', () => {
    const m = fecTrackResistance(0.05, 0.004);
    const g = m[9]! | (m[10]! << 8);
    expect(g).toBe(20500); // (5 + 200) × 100
    expect(m[11]).toBe(80); // 0.004 / 5e-5
    const down = fecTrackResistance(-0.08, 0.004);
    expect(down[9]! | (down[10]! << 8)).toBe(19200);
  });

  it('encodes wind, resistance and user config pages', () => {
    const w = fecWindResistance(0.23, 0, 1);
    expect([w[9], w[10], w[11]]).toEqual([23, 127, 100]);
    expect(fecBasicResistance(40)[11]).toBe(80);
    const u = fecUserConfig(80, 8);
    expect(u[5]! | (u[6]! << 8)).toBe(8000);
    const bike = (u[8]! >> 4) | (u[9]! << 4);
    expect(bike).toBe(160); // 8 kg / 0.05
    expect(xorOk(u)).toBe(true);
  });

  it('decodes general FE and trainer data pages', () => {
    // page 16: speed 8.333 m/s (8333 = 0x208D), HR 142
    const g = fecUnwrap(fecBroadcast([0x10, 25, 0, 0, 0x8d, 0x20, 142, 0x00]))!;
    expect(fecDecode(g)).toEqual({ speedKmh: 30, heartRateBpm: 142 });
    // page 25: cadence 92, power 0x15E = 350 W
    const t = fecUnwrap(fecBroadcast([0x19, 1, 92, 0, 0, 0x5e, 0x31, 0x20]))!;
    expect(fecDecode(t)).toEqual({ cadenceRpm: 92, powerW: 350 });
  });

  it('reads command status', () => {
    const p = fecUnwrap(fecBroadcast([0x47, 0x33, 7, 0, 0xff, 0xff, 0xff, 0xff]))!;
    expect(fecCommandStatus(p)).toEqual({ lastCommand: 0x33, status: 'pass' });
  });

  it('ignores non-ANT packets', () => {
    expect(fecUnwrap(new DataView(new Uint8Array([1, 2, 3]).buffer))).toBeNull();
  });
});
