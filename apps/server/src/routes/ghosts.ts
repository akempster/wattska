/** Ghosts: your best and last rides of a route, to ride against. */
import type { FastifyInstance } from 'fastify';
import { decodeFitDetail, ghostFromRecords, type GhostTrack, isFreeRide, type Route, thinGhost } from '@neutron/core';
import type { RideIndexEntry } from '../rideIndex.ts';
import { ID_RE } from './context.ts';

export function ghostRoutes(app: FastifyInstance): void {
  /**
   * Ghosts for a route: your best ride on it (highest average moving speed over a decent share of the route)
   * and your most recent one, as thinned distance-over-moving-time tracks. In a connected world only the
   * stretches of a ride that followed the course from its start line count (its sections).
   */
  app.get('/api/ghosts', async (req, reply) => {
    const { store, ix: { synthetic, loadRides } } = req.rider;
    const { route } = req.query as { route?: string };
    if (typeof route !== 'string' || !ID_RE.test(route)) return reply.code(400).send({ error: 'route needed' });
    if (isFreeRide(route)) return { ghosts: [] }; // no two go the same way
    const rides = await loadRides();
    const routeLen = synthetic.find((r) => r.id === route)?.lengthM ?? (await store.readJson<Route | null>(`routes/${route}.json`, null))?.lengthM ?? 0;
    /** A candidate ghost: part of a ride (ride distance fromM..toM). */
    interface Cand {
      ride: RideIndexEntry;
      fromM: number;
      toM: number;
      distM: number;
      timeS: number;
    }
    const cands: Cand[] = [];
    for (const r of rides) {
      const total = r.summary.totalDistanceM ?? 0;
      const timer = r.summary.totalTimerS ?? r.summary.totalElapsedS ?? 1;
      if (total <= 500) continue;
      if (r.sections?.length) {
        for (const sec of r.sections) {
          if (sec.courseId !== route || sec.courseFromM > 1) continue;
          const distM = Math.min(sec.toM, total) - sec.fromM;
          if (distM > 500) cands.push({ ride: r, fromM: sec.fromM, toM: sec.toM, distM, timeS: sec.movingS || (timer * distM) / total });
        }
      } else if (r.routeId === route) cands.push({ ride: r, fromM: 0, toM: Infinity, distM: total, timeS: timer });
    }
    if (!cands.length) return { ghosts: [] };
    // A best ride must have covered most of the route (or 5 km on long loops), so a short spin can't be the PR.
    const minM = Math.min(routeLen * 0.8 || 5000, 5000 + routeLen * 0.5);
    const speed = (c: Cand) => c.distM / Math.max(1, c.timeS);
    const best = cands.filter((c) => c.distM >= minM).sort((a, b) => speed(b) - speed(a))[0];
    // Rides are newest first; from the newest, its longest stretch.
    const newest = cands.filter((c) => c.ride.id === cands[0]!.ride.id).sort((a, b) => b.distM - a.distM)[0]!;
    const sameAsBest = best && best.ride.id === newest.ride.id && best.fromM === newest.fromM;
    const picks: { c: Cand; kind: GhostTrack['kind']; label: string }[] = [];
    if (best) picks.push({ c: best, kind: 'pr', label: sameAsBest ? 'Best (last ride)' : 'Best' });
    if (!sameAsBest) picks.push({ c: newest, kind: 'self', label: 'Last ride' });
    const ghosts = [];
    for (const p of picks) {
      try {
        const d = decodeFitDetail(new Uint8Array(await store.read(p.c.ride.file)));
        const t: number[] = [];
        const dist: (number | null)[] = [];
        for (let i = 0; i < d.t.length; i++) {
          const x = d.distanceM[i];
          if (x == null || x < p.c.fromM || x > p.c.toM) continue;
          t.push(d.t[i]!);
          dist.push(x);
        }
        const g = ghostFromRecords({ id: `${p.c.ride.id}@${Math.round(p.c.fromM)}`, label: p.label, kind: p.kind }, t, dist);
        if (!g) continue;
        ghosts.push({
          ...thinGhost(g, 2),
          rideId: p.c.ride.id,
          date: p.c.ride.summary.startTime,
          distanceM: g.d.at(-1),
          movingS: g.t.at(-1),
          avgPowerW: p.c.ride.summary.avgPowerW,
        });
      } catch (e) {
        app.log.warn({ ride: p.c.ride.id, err: (e as Error).message }, 'could not build ghost');
      }
    }
    return { ghosts };
  });
}
