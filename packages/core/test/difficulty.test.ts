import { describe, expect, it } from 'vitest';
import { addDifficulty, DEFAULT_PROFILE, type DifficultyStep, encodeDifficulty, parseDifficulty, RideEngine, syntheticRoutes } from '../src/index.ts';

describe('difficulty along a ride', () => {
  it('keeps only changes, and the last of several on one metre', () => {
    const s: DifficultyStep[] = [];
    for (const [d, p] of [[0, 50], [10, 50], [20, 60], [20.2, 70], [30, 80], [30, 70], [40, null]] as const) addDifficulty(s, d, p);
    expect(s).toEqual([{ fromM: 0, pct: 50 }, { fromM: 20, pct: 70 }, { fromM: 40, pct: null }]);
  });

  it('survives the trip in an upload URL; anything malformed is dropped whole', () => {
    const s = [{ fromM: 0, pct: 50 }, { fromM: 812, pct: 100 }, { fromM: 900, pct: null }];
    expect(encodeDifficulty(s)).toBe('0:50;812:100;900:-');
    expect(parseDifficulty(encodeDifficulty(s))).toEqual(s);
    for (const bad of ['', '0:101', '5:50;5:60', '0:x', 7, undefined]) expect(parseDifficulty(bad)).toEqual([]);
  });

  it('is recorded by the ride: only while hills reach the trainer, and not in ERG', () => {
    const eng = new RideEngine({ route: syntheticRoutes()[0]!, profile: DEFAULT_PROFILE, feel: { difficultyPct: 50, minGrade: -0.08, maxGrade: 0.2 } });
    let t = 0;
    const pedal = (s: number) => {
      for (const end = t + s * 1000; t < end; ) {
        t += 250;
        eng.pushTelemetry({ powerW: 200, cadenceRpm: 90 }, t);
        eng.tick(t);
      }
    };
    eng.start(0);
    pedal(10); // no trainer taking commands
    eng.hillsReach = true;
    pedal(10);
    eng.feel = { ...eng.feel, difficultyPct: 100 };
    pedal(10);
    eng.mode = 'erg';
    pedal(10);
    expect(eng.finish(t).difficulty!.map((x) => x.pct)).toEqual([null, 50, 100, null]);
  });
});

describe('pausing by hand', () => {
  it('holds a ride that had paused itself, so pedalling no longer starts it again', () => {
    const eng = new RideEngine({ route: syntheticRoutes()[0]!, profile: DEFAULT_PROFILE });
    let t = 0;
    const go = (s: number, powerW: number) => {
      for (const end = t + s * 1000; t < end; ) {
        t += 250;
        eng.pushTelemetry({ powerW }, t);
        eng.tick(t);
      }
    };
    eng.start(0);
    go(6, 0);
    expect(eng.state).toBe('paused');
    eng.pause(t);
    go(6, 200);
    expect(eng.state).toBe('paused');
    eng.resume(t);
    go(2, 200);
    expect(eng.state).toBe('riding');
  });
});
