import { describe, expect, it } from 'vitest';
import {
  cpSimParams,
  cpTargetPower,
  CscDecoder,
  encodeIndoorBikeData,
  fromHex,
  parseCpResponse,
  parseFtmsFeature,
  parseHeartRate,
  parseIndoorBikeData,
  toHex,
  chKey,
} from '../src/index.ts';

const dv = (...bytes: number[]) => new DataView(Uint8Array.from(bytes).buffer);

describe('FTMS indoor bike data', () => {
  it('parses speed, cadence, power, HR (spec layout)', () => {
    // flags: cadence(2) | power(6) | HR(9) = 0x0244; speed present (bit0 = 0)
    const d = parseIndoorBikeData(dv(0x44, 0x02, 0xc4, 0x09, 0xb4, 0x00, 0xfa, 0x00, 0x8c));
    expect(d.speedKmh).toBeCloseTo(25.0);
    expect(d.cadenceRpm).toBe(90);
    expect(d.powerW).toBe(250);
    expect(d.heartRateBpm).toBe(140);
  });

  it('handles More Data (no speed) and skips optional fields', () => {
    // flags: more data(0) | avg speed(1) | power(6) → 0x0043
    const d = parseIndoorBikeData(dv(0x43, 0x00, 0x10, 0x27, 0x2c, 0x01));
    expect(d.speedKmh).toBeUndefined();
    expect(d.powerW).toBe(300);
  });

  it('round-trips through the encoder', () => {
    const f = { speedKmh: 33.33, cadenceRpm: 92.5, distanceM: 12345, powerW: 412, heartRateBpm: 151 };
    const d = parseIndoorBikeData(encodeIndoorBikeData(f));
    expect(d).toEqual({ ...f, speedKmh: 33.33 });
  });
});

describe('FTMS control point', () => {
  it('encodes simulation parameters', () => {
    const b = cpSimParams({ windMs: 0, grade: 0.05, crr: 0.004, cw: 0.23 });
    expect(toHex(b)).toBe('110000f40128' + '17');
  });

  it('encodes negative grade', () => {
    const b = cpSimParams({ windMs: 0, grade: -0.08, crr: 0.004, cw: 0.2 });
    expect(new DataView(b.buffer).getInt16(3, true)).toBe(-800);
  });

  it('encodes target power', () => {
    expect(toHex(cpTargetPower(250))).toBe('05fa00');
  });

  it('parses responses', () => {
    expect(parseCpResponse(dv(0x80, 0x11, 0x01))).toMatchObject({ requestOp: 0x11, ok: true });
    expect(parseCpResponse(dv(0x80, 0x05, 0x05))).toMatchObject({ ok: false, text: 'control not permitted' });
    expect(parseCpResponse(dv(0x01))).toBeNull();
  });

  it('parses feature flags', () => {
    // target settings: resistance(2) power(3) sim(13) = 0x200C
    const f = parseFtmsFeature(dv(0, 0, 0, 0, 0x0c, 0x20, 0, 0));
    expect(f).toEqual({ resistance: true, erg: true, sim: true });
  });
});

describe('heart rate and cadence', () => {
  it('parses 8- and 16-bit heart rate', () => {
    expect(parseHeartRate(dv(0x00, 0x48))).toEqual({ heartRateBpm: 72 });
    expect(parseHeartRate(dv(0x01, 0x2c, 0x01))).toEqual({ heartRateBpm: 300 });
  });

  it('derives cadence from crank revolutions, with rollover', () => {
    const c = new CscDecoder();
    const crank = (revs: number, t: number) => dv(0x02, revs & 0xff, revs >> 8, t & 0xff, (t >> 8) & 0xff);
    c.parse(crank(65534, 65000), 0);
    // 3 revs in 2 s (2048 ticks), wrapping both counters → 90 rpm
    const d = c.parse(crank(1, (65000 + 2048) & 0xffff), 2000);
    expect(d.cadenceRpm).toBe(90);
    // no new revs for > 3 s → 0
    c.parse(crank(1, (65000 + 2048) & 0xffff), 4000);
    expect(c.parse(crank(1, (65000 + 2048) & 0xffff), 6000).cadenceRpm).toBe(0);
  });
});

describe('trace helpers', () => {
  it('normalises characteristic keys and hex', () => {
    expect(chKey(0x2ad2)).toBe('2ad2');
    expect(chKey('00002ad2-0000-1000-8000-00805f9b34fb')).toBe('2ad2');
    expect(toHex(fromHex('0a0bff'))).toBe('0a0bff');
  });
});
