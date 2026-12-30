/** Test rides (simulator or replay) with their markers, and Bluetooth traces. */
import type { FastifyInstance } from 'fastify';
import { type RideRecord, summariseTestRide, type TestRideSummary } from '@wattska/core';
import type { Store } from '../store.ts';
import { answer, ID_RE } from './context.ts';

export function testRideRoutes(app: FastifyInstance): void {
  // -------------------------------------------------------- test rides
  // Rides on the simulator or a replayed trace, with their markers. Kept apart from
  // rides.json, so they never count in stats, bests, career or ghosts.
  const loadTestIndex = (store: Store) => store.readJson<TestRideSummary[]>('test-rides.json', []);

  app.post('/api/test-rides', { bodyLimit: 32 * 1024 * 1024 }, async (req, reply) => {
    const { store } = req.rider;
    const body = req.body as (RideRecord & { app?: string }) | null;
    if (!body || typeof body.id !== 'string' || !ID_RE.test(body.id)) return reply.code(400).send({ error: 'bad id' });
    if (body.test !== 'sim' && body.test !== 'replay') return reply.code(400).send({ error: 'not a test ride' });
    if (!Array.isArray(body.samples) || !body.stats) return reply.code(400).send({ error: 'bad ride' });
    const { app: appVersion, ...record } = body;
    // Saving the same ride again (notes edited) replaces it.
    return store.inTurn(async () => {
      await store.writeJson(`test-rides/${record.id}.json`, record);
      const summary = summariseTestRide(record, typeof appVersion === 'string' ? appVersion.slice(0, 80) : undefined);
      const index = (await loadTestIndex(store)).filter((r) => r.id !== record.id);
      index.unshift(summary);
      index.sort((a, b) => b.startedAt - a.startedAt);
      await store.writeJson('test-rides.json', index);
      return answer(reply, 201, { ride: summary });
    });
  });

  app.get('/api/test-rides', async (req) => ({ rides: await loadTestIndex(req.rider.store) }));

  app.get('/api/test-rides/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const r = await req.rider.store.readJson<RideRecord | null>(`test-rides/${id}.json`, null);
    return r ?? reply.code(404).send({ error: 'not found' });
  });

  app.delete('/api/test-rides/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const { store } = req.rider;
    return store.inTurn(async () => {
      const index = await loadTestIndex(store);
      if (!index.some((r) => r.id === id)) return answer(reply, 404, { error: 'not found' });
      await store.moveToTrash(`test-rides/${id}.json`);
      await store.writeJson('test-rides.json', index.filter((r) => r.id !== id));
      return { ok: true };
    });
  });

  // ------------------------------------------------------------ traces
  app.post('/api/traces', { bodyLimit: 64 * 1024 * 1024 }, async (req, reply) => {
    const body = req.body as { v?: number; entries?: unknown[] };
    if (!body || body.v !== 1 || !Array.isArray(body.entries)) return reply.code(400).send({ error: 'bad trace' });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    await req.rider.store.writeJson(`traces/${name}`, body);
    return reply.code(201).send({ name, entries: body.entries.length });
  });

  app.get('/api/traces', async (req) => ({ traces: await req.rider.store.list('traces') }));

  app.get('/api/traces/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!/^[\w.-]+\.json$/.test(name)) return reply.code(400).send({ error: 'bad name' });
    return reply.header('content-type', 'application/json').send(await req.rider.store.read(`traces/${name}`));
  });
}
