import { describe, expect, it } from 'vitest';
import {
  type CareerRide,
  careerRideOf,
  computeCareer,
  courseLength,
  type CourseSection,
  DEFAULT_PROFILE,
  type DifficultyStep,
  encodeFit,
  decodeFitDetail,
  fullAscent,
  fullRiding,
  fullStretches,
  homeWorld,
  isReversed,
  LiveCareer,
  rideFacts,
  RideEngine,
  roadById,
  syntheticRoutes,
  WorldNav,
} from '../src/index.ts';

const w = homeWorld();
const course = (id: string) => w.courses.find((c) => c.id === id)!;
const len = (id: string) => courseLength(w, course(id));
const lap = (id: string, more: Partial<CourseSection> = {}): CourseSection => ({ courseId: id, fromM: 0, toM: len(id) + 5, courseFromM: 0, ...more });
const at = (...s: [number, number | null][]): DifficultyStep[] => s.map(([fromM, pct]) => ({ fromM, pct }));
const riding = (difficulty: DifficultyStep[], sections: CourseSection[]) => fullRiding({ difficulty, sections, distanceM: Math.max(...sections.map((s) => s.toM)) }, 0)!;

describe('stretches at full difficulty', () => {
  it('end where it was turned down, and start again where it went back up', () => {
    expect(fullStretches(at([0, 100], [500, 80], [510, 100]), 900)).toEqual([[0, 500], [510, 900]]);
    expect(fullStretches(at([0, 50]), 900)).toEqual([]);
    expect(fullStretches([], 900)).toEqual([]);
  });

  it('carry on over a short dropout and a slow start, but not a long one, or one that hides a lower setting', () => {
    expect(fullStretches(at([0, null], [40, 100], [500, null], [560, 100]), 900)).toEqual([[0, 900]]);
    expect(fullStretches(at([0, null], [300, 100], [500, null], [700, 100]), 900)).toEqual([[300, 500], [700, 900]]);
    expect(fullStretches(at([0, 100], [500, null], [520, 70], [540, null], [550, 100]), 900)).toEqual([[0, 500], [550, 900]]);
  });

  it('count only the climbing on them', () => {
    const d = [0, 100, 200, 300, 400];
    const alt = [0, 10, 5, 25, 65];
    expect(fullAscent(d, alt, at([0, 100]))).toBe(70);
    expect(fullAscent(d, alt, at([0, 100], [300, 50]))).toBe(30);
    expect(fullAscent(d, alt, at([0, 50]))).toBe(0);
  });
});

describe('courses and climbs at full difficulty', () => {
  it('need all of it: a whole lap, either way round, with no part turned down', () => {
    expect(riding(at([0, 100]), [lap('valley-beeches-2')]).courses).toEqual(['valley-beeches-2']);
    expect(riding(at([0, 100]), [lap('valley-beeches-2-reverse')]).courses).toEqual(['valley-beeches-2']);
    expect(riding(at([0, 100], [5000, 95], [5020, 100]), [lap('valley-beeches-2')]).courses).toEqual([]);
    expect(riding(at([0, 100]), [lap('valley-beeches-2', { toM: 9000 })]).courses).toEqual([]);
    expect(fullRiding({ sections: [lap('valley-beeches-2')], distanceM: 20_000 }, 0)).toBeUndefined(); // difficulty not saved
  });

  it('reach the pass by either ramp, from the bottom', () => {
    // The pass course: out by Old drove, up West ramp.
    const [foot, top] = (() => {
      let a = 0;
      for (const l of course('valley-pass-2').legs) {
        const m = roadById(w, l.road).lengthM;
        if (l.road === 'west-ramp') return [a, a + m];
        a += m;
      }
      throw new Error('no west ramp');
    })();
    const up = (steps: DifficultyStep[], from = 0) => riding(steps, [lap('valley-pass-2', { toM: top! + 100 - from, courseFromM: from })]).summits;
    expect(up(at([0, 100]))).toEqual(['pass']);
    expect(up(at([0, 60], [Math.round(foot!), 100]))).toEqual(['pass']);
    expect(up(at([0, 60], [Math.round(foot!) + 500, 100]))).toEqual([]);
    expect(up(at([0, 100]), foot! + 500)).toEqual([]); // joined part way up
    expect(up(at([0, 100], [Math.round(top!) - 300, 50]))).toEqual([]);
    // The other way round it's East ramp, from the orchard.
    expect(riding(at([0, 100]), [lap('valley-pass-2-reverse')]).summits).toEqual(['pass']);
    // Over it downhill doesn't count, nor do smaller hills.
    expect(riding(at([0, 100]), [lap('valley-beeches-2')]).summits).toEqual([]);
  });

  it('are seen on a real ride, the same live as from the saved file', () => {
    const route = syntheticRoutes().find((r) => r.id === 'valley-pass-2')!;
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, feel: { difficultyPct: 100, minGrade: -0.08, maxGrade: 0.2 } });
    let t = Date.UTC(2026, 11, 23, 9);
    eng.start(t);
    let mid = 0;
    while (eng.distanceM < route.lengthM + 60) {
      t += 250;
      eng.hillsReach = true;
      eng.pushTelemetry({ powerW: 600, cadenceRpm: 90 }, t);
      eng.tick(t);
      if (!mid && eng.distanceM > 1000) mid = careerRideOf('x', eng.startedAt, eng.samplesSince(0), null, { sections: eng.nav!.sections(eng.distanceM), difficulty: eng.difficultySoFar }).full!.ascentM;
    }
    const live = careerRideOf('x', eng.startedAt, eng.samplesSince(0), null, { sections: eng.nav!.sections(eng.distanceM), difficulty: eng.difficultySoFar });
    expect(live.full).toMatchObject({ courses: ['valley-pass-2'], summits: ['pass'] });
    expect(live.full!.ascentM).toBeGreaterThan(mid);
    expect(live.full!.ascentM).toBeCloseTo(live.ascentM, -1);
    const rec = eng.finish(t);
    const saved = rideFacts(decodeFitDetail(encodeFit(rec)), null, rec.difficulty);
    expect(Math.abs(saved.fullAscentM! - live.full!.ascentM)).toBeLessThan(live.full!.ascentM * 0.03);
    // A free ride up the same road counts too.
    const nav = WorldNav.free({ v: 2, world: w.id, leg: { road: 'old-drove', reverse: false }, alongM: 100, at: 1 });
    nav.update(100);
    expect(nav.sections(500).some((s) => s.courseId === 'valley-pass-2')).toBe(true);
  });
});

describe('achievements at full difficulty', () => {
  const ride = (id: string, n: number, full?: CareerRide['full']): CareerRide => ({ id, date: new Date(Date.UTC(2026, 11, n)).toISOString(), distanceM: 10_000, movingS: 1500, ascentM: 400, workKj: 300, ...(full ? { full } : {}) });
  const got = (rides: CareerRide[]) => computeCareer(rides).achievements.filter((a) => a.unlocked && a.id.startsWith('full-')).map((a) => a.id);
  const all = w.courses.filter((c) => !isReversed(c.id)).map((c) => c.id);

  it('come from rides at 100% only', () => {
    expect(got([ride('a', 1)])).toEqual([]);
    expect(got([ride('a', 1, { ascentM: 400, courses: [], summits: ['lookout'] })])).toEqual([]);
    expect(got([ride('a', 1, { ascentM: 400, courses: [all[0]!], summits: ['pass'] })])).toEqual(['full-pass', 'full-course']);
  });

  it('add up climbing and courses over rides, each course once and only the valley\'s', () => {
    const rides = all.map((c, i) => ride(c, i + 1, { ascentM: 150, courses: [c, all[0]!, 'elsewhere'], summits: [] }));
    const part = computeCareer(rides.slice(0, -1)).achievements;
    expect(part.find((a) => a.id === 'full-courses')).toMatchObject({ unlocked: null, progress: { value: 5, target: 6 } });
    expect(part.find((a) => a.id === 'full-climb-1000')!.progress).toEqual({ value: 750, target: 1000 });
    expect(got(rides)).toEqual(['full-course', 'full-courses']);
    expect(got([...rides, ride('z', 20, { ascentM: 100, courses: [], summits: [] })])).toContain('full-climb-1000');
  });

  it('pop up during the ride', () => {
    const live = new LiveCareer({ rides: [], ftpW: null, minCountedS: 120 });
    live.update(ride('now', 1));
    expect(live.update(ride('now', 1, { ascentM: 400, courses: [], summits: ['pass'] })).map((n) => (n.kind === 'achievement' ? n.id : n.kind))).toEqual(['full-pass']);
  });
});
