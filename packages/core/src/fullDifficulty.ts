/**
 * What a ride did with the hills at their real steepness (trainer difficulty 100%), for the
 * achievements: how far it climbed, which courses it went all the way round, and which big climbs
 * it took from the bottom to the top.
 */
import { fullStretches, type DifficultyStep } from './difficulty.ts';
import { courseLength, roundOnce } from './exploration.ts';
import type { CourseSection } from './nav.ts';
import { allWorlds, courseDirection, legEnds, roadById, type Course, type World } from './world.ts';

export interface FullRiding {
  ascentM: number;
  /** Courses gone all the way round, by the id of the forward one: either direction counts. */
  courses: string[];
  /** Places reached by riding the whole of a big climb up to them (node ids). */
  summits: string[];
}

/** A road that climbs at least this much, end to end, is a big climb (m). */
const BIG_CLIMB_M = 200;
/** A climb joined this far from its foot, or left this far from its top, is still all of it: junctions are wide (m). */
const END_M = 50;

/** Tops of the big climbs a stretch of a course took whole. */
function summitsOn(world: World, course: Course, s: CourseSection): string[] {
  const lap = courseLength(world, course);
  const from = s.courseFromM;
  const to = from + s.toM - s.fromM;
  const out: string[] = [];
  let at = 0;
  for (const leg of course.legs) {
    const { lengthM, pts } = roadById(world, leg.road);
    const rise = (pts.at(-1)!.ele - pts[0]!.ele) * (leg.reverse ? -1 : 1);
    if (rise >= BIG_CLIMB_M) {
      // On this lap, or a later one of the same stretch.
      for (let a = at; a < to; a += lap) if (from <= a + END_M && to >= a + lengthM - END_M) out.push(legEnds(world, leg).to);
    }
    at += lengthM;
  }
  return out;
}

/** `ascentM`: climbed at full difficulty, from the samples (fullAscent). Undefined for a ride whose difficulty wasn't saved. */
export function fullRiding(ride: { sections?: readonly CourseSection[]; difficulty?: readonly DifficultyStep[]; distanceM: number }, ascentM: number): FullRiding | undefined {
  if (!ride.difficulty?.length) return undefined;
  const full = fullStretches(ride.difficulty, ride.distanceM);
  // Only the parts of each stretch of a course that were ridden at full difficulty.
  const parts = (ride.sections ?? []).flatMap((s) =>
    full.flatMap(([a, b]) => {
      const fromM = Math.max(a, s.fromM);
      const toM = Math.min(b, s.toM);
      return toM > fromM ? [{ ...s, fromM, toM, courseFromM: s.courseFromM + fromM - s.fromM }] : [];
    }),
  );
  const courses = new Set<string>();
  const summits = new Set<string>();
  for (const world of allWorlds())
    for (const c of world.courses) {
      const own = parts.filter((s) => s.courseId === c.id);
      if (!own.length) continue;
      if (roundOnce(own, ride.distanceM, c.id, courseLength(world, c))) courses.add(courseDirection(c.id, false)!);
      for (const s of own) for (const top of summitsOn(world, c, s)) summits.add(top);
    }
  return { ascentM, courses: [...courses], summits: [...summits] };
}
