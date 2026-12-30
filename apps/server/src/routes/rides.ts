/** Rides: upload, list, delete, FIT files and details, and the stats, bests and career worked out from them. */
import type { FastifyInstance } from 'fastify';
import {
  bestRideHr,
  type CareerSoFar,
  careerDelta,
  computeCareer,
  decodeFit,
  decodeFitDetail,
  earnings,
  parseDifficulty,
  parseSections,
  type RideEarning,
  segmentBoards,
  segmentResults,
} from '@wattska/core';
import { analyse, bestCurve, careerRide, ftpFor, newBests, type RideIndexEntry, timedRide, totals, withParts } from '../rideIndex.ts';
import { sha256 } from '../store.ts';
import { joinOffer } from './joining.ts';
import { answer, clientVersionOf, type Ctx, ID_RE } from './context.ts';

export function rideRoutes(app: FastifyInstance, { build }: Ctx): void {
  app.post('/api/rides', async (req, reply) => {
    const { store, ownhub, ix: { profileFtp, loadRides, counts }, ex: { worlds, readExploration, earningRide } } = req.rider;
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 14) return reply.code(400).send({ error: 'expected a FIT file body' });
    const bytes = new Uint8Array(body);
    const summary = decodeFit(bytes);
    if (!summary.ok) return reply.code(422).send({ error: 'invalid FIT file', details: summary.errors });
    const hash = sha256(bytes);
    return store.inTurn(async () => {
      const rides = await loadRides();
      const dup = rides.find((r) => withParts(r).some((p) => p.sha256 === hash));
      if (dup) return { ride: dup, duplicate: true, pbs: [] };
      const start = summary.startTime ? new Date(summary.startTime) : new Date();
      const stamp = start.toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const id = `${stamp}-${hash.slice(0, 8)}`;
      const file = `fit/${start.getUTCFullYear()}/${String(start.getUTCMonth() + 1).padStart(2, '0')}/${id}.fit`;
      await store.writeAtomic(file, bytes);
      const q = req.query as { name?: string; route?: string; sections?: string; difficulty?: string; tz?: string; signedOut?: string };
      const sections = parseSections(q.sections);
      const difficulty = parseDifficulty(q.difficulty);
      const tzMin = q.tz && /^-?\d{1,3}$/.test(q.tz) && Math.abs(Number(q.tz)) <= 840 ? Number(q.tz) : null;
      const routeId = typeof q.route === 'string' && ID_RE.test(q.route) ? q.route : undefined;
      const entry: RideIndexEntry = {
        id,
        file,
        sha256: hash,
        uploadedAt: new Date().toISOString(),
        name: typeof q.name === 'string' ? q.name.slice(0, 120) : undefined,
        routeId,
        ...(sections.length ? { sections } : {}),
        ...(difficulty.length ? { difficulty } : {}),
        ...(tzMin != null ? { tzMin } : {}),
        // The app says so for a ride done signed out but sent after signing in. Without accounts it means nothing.
        ...(req.signedOut || (req.signedIn && q.signedOut === '1') ? { signedOut: true as const } : {}),
        summary,
        ...analyse(bytes, ftpFor(await profileFtp(), rides), { routeId, sections, difficulty }),
        clientVersion: clientVersionOf(req.headers),
        serverVersion: build.version,
      };
      const counted = rides.filter(counts);
      const pbs = counts(entry) ? newBests(counted, entry) : [];
      const before = computeCareer(counted.map(careerRide));
      rides.unshift(entry);
      rides.sort((a, b) => (b.summary.startTime ?? '').localeCompare(a.summary.startTime ?? ''));
      await store.writeJson('rides.json', rides);
      ownhub.poke();
      const career = careerDelta(before, computeCareer(rides.filter(counts).map(careerRide)), entry.id);
      const { since } = await readExploration();
      const earned: RideEarning | undefined = earnings(worlds, rides.filter(counts).map(earningRide), since).find((e) => e.id === entry.id);
      const segments = counts(entry) ? segmentResults(worlds, entry.segments ?? [], counted.map(timedRide)) : [];
      return answer(reply, 201, { ride: entry, duplicate: false, pbs, career, segments, ...(earned ? { earned } : {}), joins: joinOffer(rides, entry, since) });
    });
  });

  app.get('/api/rides', async (req) => ({ rides: await req.rider.ix.loadRides() }));

  /** The highest heart rate held for a few seconds in any stored ride (to offer as max HR). */
  app.get('/api/stats/max-hr', async (req) => ({
    best: bestRideHr((await req.rider.ix.countedRides()).map((r) => ({ id: r.id, date: r.summary.startTime, facts: r.facts }))),
  }));

  /** Level, totals, records (all time and past year) and achievements, worked out from every ride. */
  app.get('/api/career', async (req) => computeCareer((await req.rider.ix.countedRides()).map(careerRide)));

  /** What the career is worked out from, so the app can work it out during a ride. */
  app.get('/api/career/rides', async (req): Promise<CareerSoFar> => {
    const { countedRides, profileFtp, minCountedS } = req.rider.ix;
    const rides = await countedRides();
    return { rides: rides.map(careerRide), ftpW: ftpFor(await profileFtp(), rides), minCountedS };
  });

  /** Your best times over each timed climb and sprint. */
  app.get('/api/segments', async (req) => ({ segments: segmentBoards(req.rider.ex.worlds, (await req.rider.ix.countedRides()).map(timedRide)) }));

  app.get('/api/rides/:id/fit', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ride = (await req.rider.ix.loadRides()).find((r) => r.id === id);
    if (!ride) return reply.code(404).send({ error: 'not found' });
    return reply
      .header('content-type', 'application/vnd.ant.fit')
      .header('content-disposition', `attachment; filename="wattska-${ride.id}.fit"`)
      .send(await req.rider.store.read(ride.file));
  });

  app.get('/api/rides/:id/detail', async (req, reply) => {
    const { store, ix: { loadRides, counts }, ex: { readExploration } } = req.rider;
    const { id } = req.params as { id: string };
    const rides = await loadRides();
    const ride = rides.find((r) => r.id === id);
    if (!ride) return reply.code(404).send({ error: 'not found' });
    const detail = decodeFitDetail(new Uint8Array(await store.read(ride.file)));
    const others = rides.filter((r) => r.id !== id && counts(r));
    return { ride, detail, allTime: bestCurve(others), joins: joinOffer(rides, ride, (await readExploration()).since) };
  });

  app.get('/api/stats/curve', async (req) => {
    const days = Number((req.query as { days?: string }).days);
    let rides = await req.rider.ix.countedRides();
    if (Number.isFinite(days) && days > 0) {
      const since = Date.now() - days * 86400_000;
      rides = rides.filter((r) => r.summary.startTime && Date.parse(r.summary.startTime) >= since);
    }
    return { curve: bestCurve(rides), rides: rides.length };
  });

  app.get('/api/stats/bests', async (req) => {
    const rides = await req.rider.ix.countedRides();
    const best = (k: keyof ReturnType<typeof totals>) => {
      let top: { value: number; rideId: string; date?: string } | null = null;
      for (const r of rides) {
        const v = totals(r)[k];
        if (v > 0 && (!top || v > top.value)) top = { value: v, rideId: r.id, date: r.summary.startTime };
      }
      return top;
    };
    return {
      curve: bestCurve(rides),
      distance: best('distance'),
      duration: best('duration'),
      climb: best('climb'),
      work: best('work'),
      rides: rides.length,
    };
  });

  app.delete('/api/rides/:id', async (req, reply) => {
    const { store, ix: { loadRides } } = req.rider;
    const { id } = req.params as { id: string };
    return store.inTurn(async () => {
      const rides = await loadRides();
      const i = rides.findIndex((r) => r.id === id);
      if (i < 0) return answer(reply, 404, { error: 'not found' });
      const [ride] = rides.splice(i, 1);
      for (const r of withParts(ride!)) await store.moveToTrash(r.file); // recoverable from data/trash
      await store.writeJson('rides.json', rides);
      return { ok: true };
    });
  });
}
