/**
 * Simple standalone loops with known shapes, for tests. (They were built-in routes
 * until the valley's courses replaced them.)
 */
import { syntheticRoutes, type Route, type RoutePoint } from '../src/index.ts';

function synthetic(id: string, name: string, lengthM: number, eleFn: (d: number) => number): Route {
  const spacingM = 10;
  const points: RoutePoint[] = [];
  for (let d = 0; d < lengthM; d += spacingM) points.push({ d, ele: eleFn(d) });
  return { id, name, points, spacingM, lengthM, loop: true, geo: false, source: 'synthetic' };
}

/**
 * A loop described as [length m, grade %] pieces. A final piece of `closeM`
 * brings the road back to its starting height, and the grade is smoothed
 * over ~120 m so changes ramp in rather than step.
 */
function segmented(id: string, name: string, pieces: [number, number][], closeM: number, baseEle = 50): Route {
  const spacingM = 10;
  const net = pieces.reduce((a, [len, g]) => a + (len * g) / 100, 0);
  const all: [number, number][] = [...pieces, [closeM, (-net / closeM) * 100]];
  const raw: number[] = [];
  for (const [len, g] of all) for (let i = 0; i < Math.round(len / spacingM); i++) raw.push(g / 100);
  // Circular moving average keeps the total climb, so the loop still closes.
  const half = 6;
  const n = raw.length;
  const smooth = raw.map((_, i) => {
    let sum = 0;
    for (let k = -half; k <= half; k++) sum += raw[(i + k + n) % n]!;
    return sum / (2 * half + 1);
  });
  const points: RoutePoint[] = [];
  let ele = baseEle;
  for (let i = 0; i < n; i++) {
    points.push({ d: i * spacingM, ele: +ele.toFixed(2) });
    ele += smooth[i]! * spacingM;
  }
  return { id, name, points, spacingM, lengthM: n * spacingM, loop: true, geo: false, source: 'synthetic' };
}

export function classicRoutes(): Route[] {
  return [
    synthetic('flat', 'Flat loop · 10 km', 10000, () => 20),
    synthetic('rolling', 'Rolling hills · 20 km', 20000, (d) => {
      const x = (d / 20000) * Math.PI * 2;
      return 60 + 18 * Math.sin(x * 5) + 6 * Math.sin(x * 11 + 1) + 2 * Math.sin(x * 23 + 2);
    }),
    synthetic('climb', 'The Climb · 6 km at 5%', 16000, (d) => {
      // 3 km flat, 6 km at 5 %, 1 km plateau, 6 km descent back down.
      if (d < 3000) return 50;
      if (d < 9000) return 50 + (d - 3000) * 0.05;
      if (d < 10000) return 350;
      return 350 - (d - 10000) * 0.05;
    }),
    // About an hour each at ~30 km/h, with different characters.
    segmented(
      'valley',
      'Valley loop · 30 km',
      [[5000, 0.5], [3000, 3], [2000, -1], [4000, 0], [2500, 4.5], [1500, 1], [3000, -3], [4000, 0.3]],
      5000,
    ),
    segmented(
      'coast',
      'Coast road · 36 km, short sharp kickers',
      [[4000, 0], [600, 7], [800, -4], [5000, 0.5], [400, 8], [1000, -3], [6000, 0], [800, 6], [1500, -2.5], [5000, 0.3], [500, 7.5], [1200, -3]],
      9200,
      10,
    ),
    segmented(
      'two-climbs',
      'Two climbs · 32 km (4 % and 6 %)',
      [[3000, 0], [4000, 4], [3000, -4], [3000, 0], [4000, 6], [1000, 1], [5000, -4.5]],
      9000,
    ),
    segmented('repeats', 'Hill repeats · 8 km loop (2 km at 7 %)', [[1500, 0], [2000, 7], [500, 1], [2000, -6]], 2000),
    synthetic('ramble', 'Endurance ramble · 40 km, gentle', 40000, (d) => {
      const x = (d / 40000) * Math.PI * 2;
      return 80 + 25 * Math.sin(x * 3) + 8 * Math.sin(x * 7 + 1) + 3 * Math.sin(x * 17 + 2);
    }),
  ];
}

/** The loops above, then the built-in routes. */
export const allRoutes = (): Route[] => [...classicRoutes(), ...syntheticRoutes()];
