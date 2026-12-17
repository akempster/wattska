/**
 * Neutron Valley's shape, pinned down (NEU-35).
 *
 * Saved rides are matched to the valley by road id and distance along it: bests and ghosts,
 * ridden stretches, first times round a course and unlocked roads all rely on a road keeping its
 * exact shape. Each road's shape comes from a seed taken from its position in the road list, so
 * reordering or removing a road, or changing how roads are built, quietly reshapes others.
 *
 * This compares every road, junction and course with `valley-shape.json`. If a change is meant to
 * reshape something, see docs/world.md ("Changing the valley") first, then regenerate it with
 *
 *   NEUTRON_UPDATE_VALLEY=1 npx vitest run packages/core/test/valleyShape.test.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { builtInWorld, type Course, type World } from '../src/index.ts';

const FILE = new URL('./valley-shape.json', import.meta.url);

/** To the centimetre: finer than anything a rider could notice, coarse enough to ignore float noise. */
const cm = (v: number) => Math.round(v * 100);

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

const course = (c: Course) => ({ legs: c.legs.map((l) => `${l.road}${l.reverse ? '<' : '>'}`).join(' '), ...(c.replacedBy ? { replacedBy: c.replacedBy } : {}) });

function shape(w: World) {
  return {
    roads: Object.fromEntries(
      w.roads.map((r) => [
        r.id,
        {
          from: r.from,
          to: r.to,
          points: r.pts.length,
          lengthM: cm(r.lengthM) / 100,
          pts: hash(r.pts.map((p) => `${cm(p.x)},${cm(p.z)},${cm(p.ele)}`).join(';')),
        },
      ]),
    ),
    nodes: Object.fromEntries(w.nodes.map((n) => [n.id, `${cm(n.x)},${cm(n.z)},${cm(n.ele)}`])),
    courses: Object.fromEntries([...w.courses, ...w.tracks, ...(w.retired ?? [])].map((c) => [c.id, course(c)])),
  };
}

type Shape = ReturnType<typeof shape>;

/** What differs, one line each, so a failure says which roads moved. */
function differences(want: Shape, got: Shape): string[] {
  const out: string[] = [];
  for (const part of ['roads', 'nodes', 'courses'] as const) {
    const a = want[part] as Record<string, unknown>;
    const b = got[part] as Record<string, unknown>;
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(id in b)) out.push(`${part}: ${id} has gone`);
      else if (!(id in a)) out.push(`${part}: ${id} is new`);
      else if (JSON.stringify(a[id]) !== JSON.stringify(b[id])) out.push(`${part}: ${id} changed: ${JSON.stringify(a[id])} → ${JSON.stringify(b[id])}`);
    }
  }
  return out;
}

describe("Neutron Valley's shape", () => {
  it('is exactly as recorded: every road, junction and course', () => {
    const got = shape(builtInWorld());
    if (process.env.NEUTRON_UPDATE_VALLEY) writeFileSync(FILE, JSON.stringify(got, null, 2) + '\n');
    const want = JSON.parse(readFileSync(FILE, 'utf8')) as Shape;
    const diff = differences(want, got);
    expect(diff, `The valley changed shape. Saved rides may no longer line up; see docs/world.md, "Changing the valley".\n${diff.join('\n')}`).toEqual([]);
  });

  it('flags a road moved by a few centimetres, but not roads merely listed in another order', () => {
    const w = builtInWorld();
    const swapped = { ...w, roads: [w.roads[1]!, w.roads[0]!, ...w.roads.slice(2)] };
    expect(differences(shape(w), shape(swapped))).toEqual([]);
    const reshaped = { ...w, roads: w.roads.map((r, i) => (i === 0 ? { ...r, pts: r.pts.map((p) => ({ ...p, x: p.x + 0.05 })) } : r)) };
    expect(differences(shape(w), shape(reshaped))).toEqual([expect.stringMatching(/^roads: mill-lane changed/)]);
  });
});
