/** The rider profile, setups, and where the last free ride stopped. */
import type { FastifyInstance } from 'fastify';
import { normalisePlace, normaliseProfile, normaliseSetups, type WorldPlace } from '@neutron/core';
import { changedFields } from '../nucleus.ts';
import type { Store } from '../store.ts';
import './context.ts';

export function profileRoutes(app: FastifyInstance): void {
  // ------------------------------------------------------------ profile
  app.get('/api/profile', async ({ rider: { store, nucleus } }) => {
    await nucleus.fresh();
    const stored = await store.readJson<unknown>('profile.json', null);
    return { profile: normaliseProfile(stored as never), isDefault: stored == null };
  });

  app.put('/api/profile', { bodyLimit: 64 * 1024 }, async (req) => {
    const profile = await req.rider.nucleus.saveProfile(req.body, changedFields(req.query), !req.signedOut);
    return { profile, isDefault: false };
  });

  // ------------------------------------------------------------ setups
  // The whole list is read and written at once: each rider has their own, and it keeps clients simple.
  app.get('/api/setups', async ({ rider: { store } }) => {
    const stored = await store.readJson<unknown>('setups.json', null);
    return { setups: normaliseSetups(stored), isDefault: stored == null };
  });

  app.put('/api/setups', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const body = req.body as { setups?: unknown } | null;
    if (!body || !Array.isArray(body.setups)) return reply.code(400).send({ error: 'expected { setups: [...] }' });
    const setups = normaliseSetups(body.setups);
    await req.rider.store.writeJson('setups.json', setups);
    return { setups, isDefault: false };
  });

  // ------------------------------------------------------------- free ride
  // Where the last free ride stopped (docs/world.md). The newest place wins, whatever order devices send them in.
  const readPlace = async (store: Store): Promise<WorldPlace | null> => normalisePlace(await store.readJson<unknown>('world-state.json', null));
  app.get('/api/world-state', async (req) => ({ place: await readPlace(req.rider.store) }));
  app.put('/api/world-state', { bodyLimit: 8 * 1024 }, async (req, reply) => {
    const place = normalisePlace(req.body);
    if (!place) return reply.code(400).send({ error: 'not a place in the world' });
    // A device whose clock runs ahead mustn't block later rides.
    place.at = Math.min(place.at, Date.now());
    const { store } = req.rider;
    return store.inTurn(async () => {
      const stored = await readPlace(store);
      if (stored && stored.at > place.at) return { place: stored };
      await store.writeJson('world-state.json', place);
      return { place };
    });
  });
}
