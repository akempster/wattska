import { describe, expect, it } from 'vitest';
import { Decoder, Encoder, Stream } from '@garmin/fitsdk';
import { decodeFit, decodeFitDetail, DEFAULT_PROFILE, encodeFit, RideEngine, rideMessages, type RideRecord } from '../src/index.ts';
import { type FitMessage, readFit, writeFit } from '../src/fitFile.ts';
import { allRoutes } from './fixtures.ts';

const START = Date.UTC(2026, 10, 1, 7, 0, 0, 400);

/** A ride with missing readings, laps, pauses and (made-up) GPS. */
function ride(seed: number): RideRecord {
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const eng = new RideEngine({ route: allRoutes()[seed % allRoutes().length]!, profile: DEFAULT_PROFILE });
  let now = START;
  eng.start(now);
  for (let i = 0; i < 4000; i++) {
    now += 100;
    if (i % 1500 === 1499) eng.lap(now);
    if (i === 2000) {
      eng.pause(now);
      now += 40_000;
      eng.resume(now);
    }
    if (i % 10 === 0)
      eng.pushTelemetry({ powerW: rnd() < 0.1 ? undefined : Math.round(rnd() * 700), heartRateBpm: rnd() < 0.1 ? undefined : Math.round(80 + rnd() * 100), cadenceRpm: Math.round(rnd() * 120) }, now);
    eng.tick(now);
  }
  const rec = eng.finish(now);
  return { ...rec, geo: true, samples: rec.samples.map((s, i) => ({ ...s, lat: -10 + i * 1e-5, lon: 20 - i * 1e-5, altitudeM: s.altitudeM - 200 })) };
}

// ------------------------------------------------------------- Garmin's own kit, only ever used here

const NUM = { fileId: 0, session: 18, lap: 19, record: 20, event: 21, deviceInfo: 23, activity: 34 } as const;
const TIMES = new Set(['timestamp', 'startTime', 'timeCreated']);

function garminWrites(messages: readonly FitMessage[]): Uint8Array {
  const enc = new Encoder();
  for (const { kind, values } of messages)
    enc.onMesg(NUM[kind], Object.fromEntries(Object.entries(values).map(([k, v]) => [k, TIMES.has(k) ? new Date(v as number) : v])) as never);
  return enc.close();
}
function garminReads(bytes: Uint8Array) {
  const d = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  const sound = d.checkIntegrity();
  const { messages, errors } = d.read();
  return { sound, errors, messages };
}

describe('our FIT files against Garmin\'s kit', () => {
  it.each([11, 222, 3333])('hold the same values (ride %i)', (seed) => {
    const messages = rideMessages(ride(seed), { software: '0.3.0-dev.1+abc1234' });
    const [ours, theirs] = [writeFit(messages), garminWrites(messages)];
    const read = garminReads(ours);
    expect(read.sound).toBe(true);
    expect(read.errors).toEqual([]);
    expect(read.messages).toEqual(garminReads(theirs).messages);
    expect(readFit(ours)).toEqual(readFit(theirs));
  });
});

// ------------------------------------------------------------- files from elsewhere

const crc = (b: number[]) => {
  let c = 0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1;
  }
  return [c & 0xff, c >> 8];
};
const file = (body: number[]) => {
  const all = [12, 0x10, 0, 0, body.length & 0xff, body.length >> 8, 0, 0, 0x2e, 0x46, 0x49, 0x54, ...body];
  return [...all, ...crc(all)];
};
const T0 = 1_000_000_000; // a multiple of 32 s, for the compressed times
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

describe('reading FIT files from elsewhere', () => {
  // Big endian records: time, power, a field we don't know, and 3 bytes of developer data.
  const records = [
    ...[0x60, 0, 1, 0, 20, 3, 253, 4, 0x86, 7, 2, 0x84, 200, 1, 0x02, 1, 0, 3, 0],
    ...[0x00, ...be32(T0 + 30), 0, 250, 9, 1, 2, 3],
    // Then records with only power, their time packed in the header: +31 s, then past the 32 s mark.
    ...[0x41, 0, 1, 0, 20, 1, 7, 2, 0x84],
    ...[0x80 | (1 << 5) | 31, 0x01, 0x00],
    ...[0x80 | (1 << 5) | 1, 0xff, 0xff],
  ];

  it('copes with either byte order, compressed times, and data it doesn\'t know', () => {
    const f = readFit(Uint8Array.from(file(records)));
    expect(f.errors).toEqual([]);
    const at = (s: number) => (T0 + s + 631_065_600) * 1000;
    expect(f.record).toEqual([{ timestamp: at(30), power: 250 }, { timestamp: at(31), power: 256 }, { timestamp: at(33) }]);
  });

  it('reads several files one after another, wherever they start in memory', () => {
    const two = Uint8Array.from([1, 2, 3, ...file(records), ...file(records)]).subarray(3);
    expect(readFit(two)).toMatchObject({ errors: [], record: { length: 6 } });
  });

  it('says so when a file is damaged, and never throws', () => {
    const good = encodeFit(ride(5));
    expect(decodeFit(good).ok).toBe(true);
    for (let n = 0; n < good.length; n += 97) {
      expect(decodeFit(good.subarray(0, n)).ok).toBe(false);
      const bad = good.slice();
      bad[n]! ^= 0x10;
      expect(decodeFit(bad).ok).toBe(false);
      decodeFitDetail(bad);
    }
    expect(decodeFit(new Uint8Array(40)).errors).toEqual(['not a FIT file']);
  });
});

describe('writing', () => {
  it('leaves out what a field can\'t hold, rather than a wrong number', () => {
    const [r] = readFit(writeFit([{ kind: 'record', values: { timestamp: START, speed: 70, power: 65_535, heartRate: -1, cadence: 90 } }])).record;
    expect(r).toEqual({ timestamp: Math.floor(START / 1000) * 1000, cadence: 90 });
  });

  it('carries on past 16 shapes of message', () => {
    const names = ['power', 'cadence', 'heartRate', 'grade', 'speed'] as const;
    const messages: FitMessage[] = Array.from({ length: 64 }, (_, i) => ({ kind: 'record', values: Object.fromEntries(names.flatMap((n, k) => ((i >> k) & 1 ? [[n, k + 1]] : []))) }));
    expect(readFit(writeFit(messages)).record).toEqual(messages.map((m) => m.values));
    expect(garminReads(writeFit(messages)).errors).toEqual([]);
  });

  it("gives each lap's average speed over its own distance", () => {
    const f = readFit(encodeFit(ride(11)));
    expect(f.lap.length).toBeGreaterThan(2);
    for (const l of f.lap) {
      expect(l.enhancedAvgSpeed).toBeCloseTo((l.totalDistance as number) / (l.totalTimerTime as number), 2);
      expect(l.enhancedAvgSpeed).toBeLessThanOrEqual(l.enhancedMaxSpeed as number);
    }
  });
});
