/**
 * A second, tiny world for tests, to show that nothing assumes there's only one: four roads round a
 * 1.2 × 0.9 km block, one across it, and a bike shop. No scenery, no ring road, nothing retired.
 *
 *   hub ──north── east
 *    │ ╲           │
 *   west  across  side        A shop's lane runs off the hub, away from the block.
 *    │        ╲    │
 *   low ──south── corner
 */
import { reversed, SHOP_LANE_M, type Course, type Leg, type Road, type World, type WorldNode } from '../src/index.ts';

export function tinyWorld(): World {
  const nodes: WorldNode[] = [
    { id: 'tiny-hub', x: 0, z: 0, ele: 50, name: 'Hub' },
    { id: 'tiny-east', x: 1200, z: 0, ele: 60, name: 'East end' },
    { id: 'tiny-corner', x: 1200, z: 900, ele: 80, name: 'Corner' },
    { id: 'tiny-low', x: 0, z: 900, ele: 55, name: 'Low end' },
    { id: 'tiny-door', x: -SHOP_LANE_M, z: 0, ele: 50 },
  ];
  /** A straight road, with a point every 10 m. */
  const road = (id: string, name: string, from: string, to: string, more: Partial<Road> = {}): Road => {
    const a = nodes.find((n) => n.id === from)!;
    const b = nodes.find((n) => n.id === to)!;
    const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.round(lengthM / 10);
    const at = (p: number, q: number, i: number) => p + ((q - p) * i) / n;
    const pts = Array.from({ length: n + 1 }, (_, i) => ({ x: at(a.x, b.x, i), z: at(a.z, b.z, i), ele: at(a.ele, b.ele, i) }));
    return { id, name, from, to, pts, lengthM, ...more };
  };
  const leg = (r: string, reverse = false): Leg => ({ road: r, reverse });
  const courses: Course[] = [
    { id: 'tiny-loop', name: 'Half the block', legs: [leg('tiny-north'), leg('tiny-side'), leg('tiny-across', true)] },
    { id: 'tiny-block', name: 'Round the block', legs: [leg('tiny-north'), leg('tiny-side'), leg('tiny-south'), leg('tiny-west')] },
  ];
  return {
    id: 'tiny-world',
    name: 'Tiny world',
    nodes,
    roads: [
      road('tiny-north', 'North side', 'tiny-hub', 'tiny-east'),
      road('tiny-side', 'East side', 'tiny-east', 'tiny-corner'),
      road('tiny-south', 'South side', 'tiny-corner', 'tiny-low'),
      road('tiny-west', 'West side', 'tiny-low', 'tiny-hub'),
      road('tiny-across', 'Across', 'tiny-hub', 'tiny-corner'),
      road('tiny-lane', 'Tiny Cycles', 'tiny-hub', 'tiny-door', { shop: 'tiny-cycles' }),
    ],
    courses: [...courses, ...courses.map(reversed)],
    tracks: [],
    startRoads: ['tiny-north', 'tiny-side', 'tiny-across'],
    startCourse: 'tiny-loop',
    appeal: { 'tiny-west': 2 },
  };
}
