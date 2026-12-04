import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import {
  buildRoute,
  decodeFit,
  normaliseProfile,
  parseGpx,
  summarise,
  syntheticRoutes,
  type FitSummary,
  type Route,
  type RouteSummary,
} from '@neutron/core';
import { sha256, Store } from './store.ts';

export interface RideIndexEntry {
  id: string;
  file: string;
  sha256: string;
  uploadedAt: string;
  name?: string;
  summary: FitSummary;
}

export interface AppOptions {
  dataDir: string;
  clientDist?: string;
  logger?: boolean;
}

const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024 });
  const store = new Store(opts.dataDir);
  await store.init();

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 32 * 1024 * 1024 }, (_r, b, done) =>
    done(null, b),
  );
  app.addContentTypeParser(
    ['application/gpx+xml', 'application/xml', 'text/xml', 'text/plain'],
    { parseAs: 'string', bodyLimit: 32 * 1024 * 1024 },
    (_r, b, done) => done(null, b),
  );

  app.get('/api/health', async () => ({ ok: true, version: 1 }));

  // ------------------------------------------------------------ profile
  app.get('/api/profile', async () => {
    const stored = await store.readJson<unknown>('profile.json', null);
    return { profile: normaliseProfile(stored as never), isDefault: stored == null };
  });

  app.put('/api/profile', { bodyLimit: 64 * 1024 }, async (req) => {
    const profile = normaliseProfile(req.body as never);
    await store.writeJson('profile.json', profile);
    return { profile, isDefault: false };
  });

  // ------------------------------------------------------------- rides
  const loadRides = () => store.readJson<RideIndexEntry[]>('rides.json', []);

  app.post('/api/rides', async (req, reply) => {
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 14) return reply.code(400).send({ error: 'expected a FIT file body' });
    const bytes = new Uint8Array(body);
    const summary = decodeFit(bytes);
    if (!summary.ok) return reply.code(422).send({ error: 'invalid FIT file', details: summary.errors });
    const hash = sha256(bytes);
    const rides = await loadRides();
    const dup = rides.find((r) => r.sha256 === hash);
    if (dup) return { ride: dup, duplicate: true };
    const start = summary.startTime ? new Date(summary.startTime) : new Date();
    const stamp = start.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const id = `${stamp}-${hash.slice(0, 8)}`;
    const file = `fit/${start.getUTCFullYear()}/${String(start.getUTCMonth() + 1).padStart(2, '0')}/${id}.fit`;
    await store.writeAtomic(file, bytes);
    const q = req.query as { name?: string };
    const entry: RideIndexEntry = {
      id,
      file,
      sha256: hash,
      uploadedAt: new Date().toISOString(),
      name: typeof q.name === 'string' ? q.name.slice(0, 120) : undefined,
      summary,
    };
    rides.unshift(entry);
    rides.sort((a, b) => (b.summary.startTime ?? '').localeCompare(a.summary.startTime ?? ''));
    await store.writeJson('rides.json', rides);
    return reply.code(201).send({ ride: entry, duplicate: false });
  });

  app.get('/api/rides', async () => ({ rides: await loadRides() }));

  app.get('/api/rides/:id/fit', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ride = (await loadRides()).find((r) => r.id === id);
    if (!ride) return reply.code(404).send({ error: 'not found' });
    return reply
      .header('content-type', 'application/vnd.ant.fit')
      .header('content-disposition', `attachment; filename="neutron-${ride.id}.fit"`)
      .send(await store.read(ride.file));
  });

  app.delete('/api/rides/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const rides = await loadRides();
    const i = rides.findIndex((r) => r.id === id);
    if (i < 0) return reply.code(404).send({ error: 'not found' });
    const [ride] = rides.splice(i, 1);
    await store.moveToTrash(ride!.file); // recoverable from data/trash
    await store.writeJson('rides.json', rides);
    return { ok: true };
  });

  // ------------------------------------------------------------ traces
  app.post('/api/traces', { bodyLimit: 64 * 1024 * 1024 }, async (req, reply) => {
    const body = req.body as { v?: number; entries?: unknown[] };
    if (!body || body.v !== 1 || !Array.isArray(body.entries)) return reply.code(400).send({ error: 'bad trace' });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    await store.writeJson(`traces/${name}`, body);
    return reply.code(201).send({ name, entries: body.entries.length });
  });

  app.get('/api/traces', async () => ({ traces: await store.list('traces') }));

  app.get('/api/traces/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!/^[\w.-]+\.json$/.test(name)) return reply.code(400).send({ error: 'bad name' });
    return reply.header('content-type', 'application/json').send(await store.read(`traces/${name}`));
  });

  // ------------------------------------------------------------ routes
  const synthetic = syntheticRoutes();
  const loadRouteIndex = () => store.readJson<RouteSummary[]>('routes.json', []);

  app.get('/api/routes', async () => ({
    routes: [...synthetic.map(summarise), ...(await loadRouteIndex())],
  }));

  app.get('/api/routes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const s = synthetic.find((r) => r.id === id);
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
    await store.writeJson(`routes/${id}.json`, route);
    const index = (await loadRouteIndex()).filter((r) => r.id !== id);
    const summary = summarise(route);
    index.unshift(summary);
    await store.writeJson('routes.json', index);
    return reply.code(201).send({ route: summary });
  });

  app.delete('/api/routes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id) || synthetic.some((r) => r.id === id)) return reply.code(400).send({ error: 'bad id' });
    const index = await loadRouteIndex();
    if (!index.some((r) => r.id === id)) return reply.code(404).send({ error: 'not found' });
    await store.moveToTrash(`routes/${id}.json`);
    await store.writeJson('routes.json', index.filter((r) => r.id !== id));
    return { ok: true };
  });

  // ------------------------------------------------------------ client
  if (opts.clientDist && existsSync(opts.clientDist)) {
    await app.register(fastifyStatic, { root: opts.clientDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
