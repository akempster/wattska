/** Exploring: which roads are unlocked, and the Gels to unlock more (docs/world.md). */
import type { FastifyInstance } from 'fastify';
import {
  allWorlds,
  type EarningRide,
  type Exploration,
  explorationView,
  lockableRoads,
  newExploration,
  normaliseExploration,
  roadPrice,
} from '@neutron/core';
import type { RideIndex, RideIndexEntry } from '../rideIndex.ts';
import type { Store } from '../store.ts';
import './context.ts';

/** Exploring's state over the store. Begins the first time this version runs: rides before that earn nothing. */
export async function openExploring(store: Store, { loadRides, countedRides }: RideIndex) {
  const worlds = allWorlds();
  const EXPLORATION = 'exploration.json';
  const begun = newExploration(Date.now());
  const readExploration = async (): Promise<Exploration> => normaliseExploration(await store.readJson<unknown>(EXPLORATION, null), worlds) ?? begun;
  // A damaged file is left alone to be looked at, and must not stop the server.
  if ((await store.readJson<unknown>(EXPLORATION, null).catch(() => 'damaged')) == null) await store.writeJson(EXPLORATION, begun);
  const earningRide = (r: RideIndexEntry): EarningRide => ({
    id: r.id,
    startedAt: Date.parse(r.summary.startTime ?? r.uploadedAt),
    distanceM: r.summary.totalDistanceM ?? 0,
    ascentM: r.summary.totalAscentM ?? 0,
    sections: r.sections,
    tzMin: r.tzMin,
    curve: r.curve,
    facts: r.facts,
  });
  const exploring = async (s?: Exploration) =>
    explorationView(
      worlds,
      s ?? (await readExploration()),
      (await countedRides()).map(earningRide),
      (await loadRides()).map((r) => ({ ...earningRide(r), routeId: r.routeId })),
    );
  return { worlds, EXPLORATION, readExploration, earningRide, exploring };
}

export type Exploring = Awaited<ReturnType<typeof openExploring>>;

export function explorationRoutes(app: FastifyInstance): void {
  app.get('/api/exploration', async (req) => req.rider.ex.exploring());
  app.put('/api/exploration', async (req, reply) => {
    const { openAll } = (req.body ?? {}) as { openAll?: unknown };
    if (typeof openAll !== 'boolean') return reply.code(400).send({ error: 'openAll must be true or false' });
    const { store, ex: { EXPLORATION, readExploration, exploring } } = req.rider;
    const next = { ...(await readExploration()), openAll };
    await store.writeJson(EXPLORATION, next);
    return exploring(next);
  });
  // One at a time: two devices can't spend the same currency.
  let unlocking: Promise<unknown> = Promise.resolve();
  app.post('/api/exploration/unlock', async (req, reply) => {
    const { store, ex: { worlds, EXPLORATION, readExploration, exploring } } = req.rider;
    const { road } = (req.body ?? {}) as { road?: unknown };
    const world = worlds.find((w) => lockableRoads(w).includes(road as string));
    if (typeof road !== 'string' || !world) return reply.code(400).send({ error: 'not a road that can be unlocked' });
    const buy = async () => {
      const s = await readExploration();
      const now = await exploring(s);
      if (now.unlocked.includes(road)) return now; // sent twice
      const cost = roadPrice(world, road, s.unlocked.length);
      if (cost > now.balance) return null;
      const next = { ...s, unlocked: [...s.unlocked, { road, cost, at: Date.now() }] };
      await store.writeJson(EXPLORATION, next);
      return exploring(next);
    };
    const bought = unlocking.then(buy, buy);
    unlocking = bought.catch(() => {});
    return (await bought) ?? reply.code(409).send({ error: 'not enough to unlock this road' });
  });
}
