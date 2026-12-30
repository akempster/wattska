import { describe, expect, it } from 'vitest';
import { decodeFit, decodeFitDetail, DEFAULT_PROFILE, encodeFit, joinAlong, joinFits, joinGapMs, powerCurve, RideEngine } from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

const START = Date.UTC(2026, 11, 20, 9);

function ride(startedAt: number, seconds: number, watts: number, route = 1, lapAt?: number) {
  const eng = new RideEngine({ route: allRoutes()[route]!, profile: DEFAULT_PROFILE });
  let now = startedAt;
  eng.start(now);
  for (let i = 0; i < seconds * 10; i++) {
    now += 100;
    if (i === (lapAt ?? -1) * 10) eng.lap(now);
    eng.pushTelemetry({ powerW: watts, heartRateBpm: 130, cadenceRpm: 88 }, now);
    eng.tick(now);
  }
  return { fit: encodeFit(eng.finish(now), { software: '0.2.1' }), end: now };
}

describe('joining two rides', () => {
  const a = ride(START, 150, 180);
  const b = ride(a.end + 30_000, 300, 220, 2, 100);
  const [sa, sb] = [decodeFit(a.fit), decodeFit(b.fit)];
  const joined = joinFits(a.fit, b.fit);
  const s = decodeFit(joined);

  it('adds up to one valid ride, with the gap as a pause', () => {
    expect(s.ok).toBe(true);
    expect(s.startTime).toBe(sa.startTime);
    expect(s.records).toBe(sa.records + sb.records);
    expect(s.totalTimerS).toBe(sa.totalTimerS! + sb.totalTimerS!);
    expect(s.totalDistanceM).toBeCloseTo(sa.totalDistanceM! + sb.totalDistanceM!, 0);
    expect(s.totalElapsedS).toBeCloseTo((b.end - START) / 1000, -0.5);
    expect(s.software).toBe('Wattska 0.2.1');
  });

  it('takes a ride recorded when the app was called Neutron', () => {
    const old = Buffer.from(b.fit);
    old.write('Neutron', old.indexOf('Wattska'));
    let crc = 0; // the file's own check on its contents, which has just changed
    for (const byte of old.subarray(0, -2)) {
      crc ^= byte;
      for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
    old.writeUInt16LE(crc, old.length - 2);
    expect(decodeFit(old).software).toBe('Neutron 0.2.1');
    expect(decodeFit(joinFits(a.fit, old)).software).toBe('Wattska 0.2.1');
  });

  it('keeps the laps, and every reading', () => {
    const [da, db, d] = [decodeFitDetail(a.fit), decodeFitDetail(b.fit), decodeFitDetail(joined)];
    expect(d.laps.map((l) => l.durationS)).toEqual([...da.laps, ...db.laps].map((l) => l.durationS));
    expect(d.laps.map((l) => l.avgPowerW)).toEqual([...da.laps, ...db.laps].map((l) => l.avgPowerW));
    expect(d.power).toEqual([...da.power, ...db.power]);
    expect(d.altitudeM).toEqual([...da.altitudeM, ...db.altitudeM]);
    expect(d.distanceM.every((x, i) => i === 0 || x! >= d.distanceM[i - 1]!)).toBe(true);
  });

  it("doesn't count the step in height between them as climbing", () => {
    expect(s.totalAscentM).toBe(sa.totalAscentM! + sb.totalAscentM!);
  });

  it("doesn't join up the power either side of the gap", () => {
    const [d, db] = [decodeFitDetail(joined), decodeFitDetail(b.fit)];
    const best = (x: typeof d) => powerCurve(x.power.map((w) => w ?? 0), [300], x.t)[300];
    expect(best(d)).toBe(best(db));
    // Straight through, the 30 s between them would vanish.
    expect(powerCurve(d.power.map((w) => w ?? 0), [450])[450]).toBeGreaterThan(powerCurve(d.power.map((w) => w ?? 0), [450], d.t)[450]! + 10);
  });

  it('can be joined to a third', () => {
    const c = ride(b.end + 60_000, 60, 150);
    expect(decodeFit(joinFits(joined, c.fit)).records).toBe(s.records + decodeFit(c.fit).records);
  });

  it('is for rides close together', () => {
    expect(joinGapMs(1000, 31_000)).toBe(30_000);
    expect(joinGapMs(2000, 1500)).toBe(0);
    expect(joinGapMs(0, 16 * 60_000)).toBeNull();
    expect(joinGapMs(60_000, 0)).toBeNull();
  });

  it('moves the second ride\'s courses and difficulty along', () => {
    const j = joinAlong(
      { distanceM: 1000.4, timerS: 150, sections: [{ courseId: 'x', fromM: 0, toM: 1001, courseFromM: 0 }], difficulty: [{ fromM: 0, pct: 50 }] },
      { distanceM: 2000, timerS: 300, routeId: 'my-gpx' },
    );
    expect(j.sections).toEqual([
      { courseId: 'x', fromM: 0, toM: 1000, courseFromM: 0 },
      { courseId: 'my-gpx', fromM: 1000, toM: 3000, courseFromM: 0, movingS: 300 },
    ]);
    expect(j.difficulty).toEqual([{ fromM: 0, pct: 50 }, { fromM: 1000, pct: null }]);
  });
});
