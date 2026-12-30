/** Routes and workouts: the built-in ones and those imported from GPX or .zwo files. */
import type { FastifyInstance } from 'fastify';
import {
  buildRoute,
  BUILTIN_WORKOUTS,
  parseGpx,
  parseZwo,
  type Route,
  summarise,
  summariseWorkout,
  type Workout,
  type WorkoutSummary,
} from '@wattska/core';
import { sha256 } from '../store.ts';
import type { Store } from '../store.ts';
import { answer, ID_RE } from './context.ts';

export function libraryRoutes(app: FastifyInstance): void {
  // ------------------------------------------------------------ routes

  app.get('/api/routes', async ({ rider: { ix } }) => ({
    routes: [...ix.synthetic.map(summarise), ...(await ix.loadRouteIndex())],
  }));

  app.get('/api/routes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const { store, ix } = req.rider;
    const s = ix.synthetic.find((r) => r.id === id);
    if (s) return s;
    const r = await store.readJson<Route | null>(`routes/${id}.json`, null);
    return r ?? reply.code(404).send({ error: 'not found' });
  });

  app.post('/api/routes', async (req, reply) => {
    const text = req.body;
    if (typeof text !== 'string') return reply.code(415).send({ error: 'send GPX as text/xml' });
    const gpx = parseGpx(text);
    const q = req.query as { name?: string };
    const name = (typeof q.name === 'string' && q.name.trim()) || gpx.name || 'Imported route';
    const id = `r-${sha256(new TextEncoder().encode(text)).slice(0, 12)}`;
    let route: Route;
    try {
      route = buildRoute(id, name.slice(0, 120), gpx.points, 'gpx');
    } catch (e) {
      return reply.code(422).send({ error: (e as Error).message });
    }
    const { store, ix } = req.rider;
    return store.inTurn(async () => {
      await store.writeJson(`routes/${id}.json`, route);
      const index = (await ix.loadRouteIndex()).filter((r) => r.id !== id);
      const summary = summarise(route);
      index.unshift(summary);
      await store.writeJson('routes.json', index);
      return answer(reply, 201, { route: summary });
    });
  });

  app.delete('/api/routes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { store, ix } = req.rider;
    if (!ID_RE.test(id) || ix.synthetic.some((r) => r.id === id)) return reply.code(400).send({ error: 'bad id' });
    return store.inTurn(async () => {
      const index = await ix.loadRouteIndex();
      if (!index.some((r) => r.id === id)) return answer(reply, 404, { error: 'not found' });
      await store.moveToTrash(`routes/${id}.json`);
      await store.writeJson('routes.json', index.filter((r) => r.id !== id));
      return { ok: true };
    });
  });

  // ---------------------------------------------------------- workouts
  const loadWorkoutIndex = (store: Store) => store.readJson<WorkoutSummary[]>('workouts.json', []);

  app.get('/api/workouts', async (req) => ({
    workouts: [...BUILTIN_WORKOUTS.map(summariseWorkout), ...(await loadWorkoutIndex(req.rider.store))],
  }));

  app.get('/api/workouts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const b = BUILTIN_WORKOUTS.find((w) => w.id === id);
    if (b) return b;
    const w = await req.rider.store.readJson<Workout | null>(`workouts/${id}.json`, null);
    return w ?? reply.code(404).send({ error: 'not found' });
  });

  app.post('/api/workouts', async (req, reply) => {
    const text = req.body;
    if (typeof text !== 'string') return reply.code(415).send({ error: 'send .zwo as text/xml' });
    const id = `w-${sha256(new TextEncoder().encode(text)).slice(0, 12)}`;
    let w: Workout;
    try {
      w = parseZwo(text, id);
    } catch (e) {
      return reply.code(422).send({ error: (e as Error).message });
    }
    const { store } = req.rider;
    return store.inTurn(async () => {
      await store.writeJson(`workouts/${id}.json`, w);
      const index = (await loadWorkoutIndex(store)).filter((x) => x.id !== id);
      index.unshift(summariseWorkout(w));
      await store.writeJson('workouts.json', index);
      return answer(reply, 201, { workout: summariseWorkout(w) });
    });
  });

  app.delete('/api/workouts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id) || BUILTIN_WORKOUTS.some((w) => w.id === id)) return reply.code(400).send({ error: 'bad id' });
    const { store } = req.rider;
    return store.inTurn(async () => {
      const index = await loadWorkoutIndex(store);
      if (!index.some((w) => w.id === id)) return answer(reply, 404, { error: 'not found' });
      await store.moveToTrash(`workouts/${id}.json`);
      await store.writeJson('workouts.json', index.filter((w) => w.id !== id));
      return { ok: true };
    });
  });
}
