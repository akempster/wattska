/** Joining a ride to the one just before it, and splitting them again (core join.ts). */
import type { FastifyInstance } from 'fastify';
import { decodeFit, joinAlong, joinFits, joinGapMs, type JoinOffer } from '@wattska/core';
import { analyse, ftpFor, type RideIndexEntry } from '../rideIndex.ts';
import { sha256 } from '../store.ts';
import { answer, type Ctx } from './context.ts';

const startOf = (r: RideIndexEntry) => Date.parse(r.summary.startTime ?? '');
const newestFirst = (a: RideIndexEntry, b: RideIndexEntry) => (b.summary.startTime ?? '').localeCompare(a.summary.startTime ?? '');

/** The ride just before this one, if it ended recently enough to join, and how long the gap was. */
function before(rides: RideIndexEntry[], ride: RideIndexEntry, since: number): { prev: RideIndexEntry; gapMs: number } | null {
  const start = startOf(ride);
  const prev = rides.filter((r) => r.id !== ride.id && startOf(r) <= start).sort((a, b) => startOf(b) - startOf(a))[0];
  if (!prev) return null;
  // Rides from before exploring began earn no Gels: joined to one, this ride would lose its own.
  if (startOf(prev) < since && start >= since) return null;
  const gapMs = joinGapMs(startOf(prev) + (prev.summary.totalElapsedS ?? 0) * 1000, start);
  return gapMs == null ? null : { prev, gapMs };
}

export function joinOffer(rides: RideIndexEntry[], ride: RideIndexEntry, since: number): JoinOffer | null {
  const b = before(rides, ride, since);
  if (!b) return null;
  const s = b.prev.summary;
  return { id: b.prev.id, name: b.prev.name, startTime: s.startTime!, timerS: s.totalTimerS ?? 0, distanceM: s.totalDistanceM ?? 0, gapS: Math.round(b.gapMs / 1000) };
}

const part = (r: RideIndexEntry) => ({ distanceM: r.summary.totalDistanceM ?? 0, timerS: r.summary.totalTimerS ?? 0, routeId: r.routeId, sections: r.sections, difficulty: r.difficulty });

export function joiningRoutes(app: FastifyInstance, { build }: Ctx): void {
  app.post('/api/rides/:id/join', (req, reply) =>
    req.rider.store.inTurn(async () => {
      const { store, ix: { loadRides, profileFtp }, ex: { readExploration } } = req.rider;
      const { id } = req.params as { id: string };
      const rides = await loadRides();
      const b = rides.find((r) => r.id === id);
      if (!b) return answer(reply, 404, { error: 'not found' });
      const a = before(rides, b, (await readExploration()).since)?.prev;
      if (!a) return answer(reply, 409, { error: 'there is no ride just before this one to join it to' });
      const bytes = joinFits(new Uint8Array(await store.read(a.file)), new Uint8Array(await store.read(b.file)));
      const summary = decodeFit(bytes);
      if (!summary.ok) return answer(reply, 500, { error: 'the joined file is not valid', details: summary.errors });
      const hash = sha256(bytes);
      const newId = `${new Date(startOf(a)).toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${hash.slice(0, 8)}`;
      const file = `fit/${new Date(startOf(a)).getUTCFullYear()}/${newId.slice(5, 7)}/${newId}.fit`;
      const { sections, difficulty } = joinAlong(part(a), part(b));
      // Named for the longer of the two.
      const main = (a.summary.totalTimerS ?? 0) > (b.summary.totalTimerS ?? 0) ? a : b;
      const tzMin = a.tzMin ?? b.tzMin;
      const ride: RideIndexEntry = {
        id: newId,
        file,
        sha256: hash,
        uploadedAt: new Date().toISOString(),
        name: main.name,
        routeId: main.routeId,
        ...(sections.length ? { sections } : {}),
        ...(difficulty.length ? { difficulty } : {}),
        ...(tzMin != null ? { tzMin } : {}),
        ...(a.signedOut || b.signedOut ? { signedOut: true as const } : {}),
        summary,
        ...analyse(bytes, ftpFor(await profileFtp(), rides), { routeId: main.routeId, sections, difficulty }),
        clientVersion: b.clientVersion,
        serverVersion: build.version,
        joined: [a, b],
      };
      await store.writeAtomic(file, bytes);
      await store.writeJson('rides.json', [...rides.filter((r) => r !== a && r !== b), ride].sort(newestFirst));
      req.rider.ownhub.poke();
      return answer(reply, 201, { ride });
    }),
  );

  app.post('/api/rides/:id/split', (req, reply) =>
    req.rider.store.inTurn(async () => {
      const { store, ix: { loadRides, profileFtp } } = req.rider;
      const { id } = req.params as { id: string };
      const rides = await loadRides();
      const ride = rides.find((r) => r.id === id);
      if (!ride) return answer(reply, 404, { error: 'not found' });
      if (!ride.joined) return answer(reply, 409, { error: 'this ride was not joined' });
      const ftp = ftpFor(await profileFtp(), rides);
      // Worked out again, in case the rules have moved on since they were joined.
      const parts = await Promise.all(ride.joined.map(async (r) => ({ ...r, ...analyse(new Uint8Array(await store.read(r.file)), ftp, r) })));
      await store.writeJson('rides.json', [...rides.filter((r) => r !== ride), ...parts].sort(newestFirst));
      req.rider.ownhub.poke();
      await store.moveToTrash(ride.file);
      return { rides: parts };
    }),
  );
}
