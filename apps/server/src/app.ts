import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { registerLive } from './live.ts';
import { RidePublisher, type MqttOptions } from './mqtt.ts';
import {
  builtInWorld,
  earnings,
  explorationView,
  lockableRoads,
  newExploration,
  normaliseExploration,
  roadPrice,
  type EarningRide,
  type Exploration,
  type RideEarning,
  careerDelta,
  ghostFromRecords,
  thinGhost,
  parseSections,
  isFreeRide,
  normalisePlace,
  type WorldPlace,
  type CourseSection,
  type RideRecord,
  type TestRideSummary,
  summariseTestRide,
  type GhostTrack,
  computeCareer,
  bestRideHr,
  FACTS_VERSION,
  rideFacts,
  type CareerRide,
  type RideFacts,
  normaliseSetups,
  BUILTIN_WORKOUTS,
  buildRoute,
  CURVE_DURATIONS,
  MIN_COUNTED_S,
  decodeFit,
  decodeFitDetail,
  parseZwo,
  powerCurve,
  summariseWorkout,
  type Workout,
  type WorkoutSummary,
  normaliseProfile,
  parseGpx,
  summarise,
  syntheticRoutes,
  type FitSummary,
  type Route,
  type RouteSummary,
  type BuildInfo,
  checkCompatibility,
  parseSemver,
} from '@neutron/core';
import { sha256, Store } from './store.ts';

export interface RideIndexEntry {
  id: string;
  file: string;
  sha256: string;
  uploadedAt: string;
  name?: string;
  /** Route the ride was on (sent by the client since 0.1.1; older rides matched by name). */
  routeId?: string;
  /** In a connected world: the stretches that followed each course (docs/world.md). */
  sections?: CourseSection[];
  summary: FitSummary;
  /** Mean-maximal power by duration (s → W). */
  curve?: Record<string, number>;
  /** Which way the curve was worked out (CURVE_VERSION); older ones are worked out again. */
  curveV?: number;
  /** Max speed and fastest efforts, worked out once from the samples (see core career.ts). */
  facts?: RideFacts;
  /** App version that recorded the ride, and server version that stored it. */
  clientVersion?: string;
  serverVersion?: string;
}

export type PersonalBest =
  | { kind: 'power'; durationS: number; value: number; previous: number | null }
  | { kind: 'distance' | 'duration' | 'climb' | 'work'; value: number; previous: number | null };

/** Best power per duration across rides, with where it came from. */
export function bestCurve(rides: RideIndexEntry[]): Record<string, { watts: number; rideId: string; date?: string }> {
  const best: Record<string, { watts: number; rideId: string; date?: string }> = {};
  for (const r of rides) {
    for (const [d, w] of Object.entries(r.curve ?? {})) {
      if (!best[d] || w > best[d].watts) best[d] = { watts: w, rideId: r.id, date: r.summary.startTime };
    }
  }
  return best;
}

/**
 * Curves stored with an older version are worked out again. Version 2 left out
 * short high-cadence bursts between coasting, which threw away real sprints;
 * version 3 counts all the power in the file.
 */
const CURVE_VERSION = 3;


const totals = (r: RideIndexEntry) => ({
  distance: r.summary.totalDistanceM ?? 0,
  duration: r.summary.totalTimerS ?? 0,
  climb: r.summary.totalAscentM ?? 0,
  work: Math.round(((r.summary.avgPowerW ?? 0) * (r.summary.totalTimerS ?? 0)) / 1000),
});

/** Personal bests the new ride sets against the earlier ones. */
export function newBests(prev: RideIndexEntry[], ride: RideIndexEntry): PersonalBest[] {
  const out: PersonalBest[] = [];
  const curve = bestCurve(prev);
  for (const [d, w] of Object.entries(ride.curve ?? {})) {
    const p = curve[d]?.watts ?? null;
    if (Number(d) >= 5 && (p == null || w > p)) out.push({ kind: 'power', durationS: Number(d), value: w, previous: p });
  }
  const t = totals(ride);
  for (const k of ['distance', 'duration', 'climb', 'work'] as const) {
    const p = prev.length ? Math.max(...prev.map((r) => totals(r)[k])) : null;
    if (t[k] > 0 && (p == null || t[k] > p)) out.push({ kind: k, value: t[k], previous: p });
  }
  return out;
}

/** Power curve and career facts from a ride's samples (one decode). */
function analyse(bytes: Uint8Array, ftpW: number | null): { curve: Record<string, number>; curveV: number; facts: RideFacts } {
  const d = decodeFitDetail(bytes);
  return { curve: powerCurve(d.power.map((w) => w ?? 0), CURVE_DURATIONS), curveV: CURVE_VERSION, facts: rideFacts(d, ftpW) };
}

/**
 * FTP for the effort bonus: the rider's own setting, else 95 % of their best
 * 20-minute power, else none (rides then earn base XP only).
 */
function ftpFor(profileFtp: number | undefined, rides: RideIndexEntry[]): number | null {
  if (profileFtp) return profileFtp;
  const best20 = Math.max(0, ...rides.map((r) => r.curve?.['1200'] ?? 0));
  return best20 > 0 ? Math.round(best20 * 0.95) : null;
}

export function careerRide(r: RideIndexEntry): CareerRide {
  const t = totals(r);
  return {
    id: r.id,
    date: r.summary.startTime,
    name: r.name,
    distanceM: t.distance,
    movingS: t.duration,
    ascentM: t.climb,
    workKj: t.work,
    curve: r.curve,
    facts: r.facts,
  };
}

export interface AppOptions {
  dataDir: string;
  clientDist?: string;
  logger?: boolean;
  /** Version and build metadata; tests use a fixed placeholder. */
  build?: BuildInfo;
  /** Rides shorter than this (s) are false starts (default MIN_COUNTED_S; the end-to-end tests ride shorter). */
  minCountedS?: number;
  /** Publish the live ride to an MQTT broker for Home Assistant; absent = off. */
  mqtt?: MqttOptions | null;
}

const CLIENT_HEADER = 'x-neutron-client';
const VERSION_HEADER = 'x-neutron-version';

/** Read the client's version header, if it is a well-formed semver string. */
function clientVersionOf(headers: Record<string, unknown>): string | undefined {
  const v = headers[CLIENT_HEADER];
  return typeof v === 'string' && v.length <= 80 && parseSemver(v) ? v : undefined;
}

const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024 });
  const store = new Store(opts.dataDir);
  await store.init();
  const build: BuildInfo = opts.build ?? {
    version: '0.0.0-test',
    base: '0.0.0',
    commit: null,
    dirty: false,
    builtAt: new Date(0).toISOString(),
  };
  app.log.info({ build }, `neutron server ${build.version}`);

  // Every response says which server build produced it; mismatched clients are logged once each.
  const warned = new Set<string>();
  app.addHook('onRequest', async (req, reply) => {
    reply.header(VERSION_HEADER, build.version);
    const cv = clientVersionOf(req.headers);
    if (cv && !warned.has(cv)) {
      const c = checkCompatibility(cv, build.version);
      if (!c.ok) {
        warned.add(cv);
        req.log.warn({ client: cv, server: build.version }, `incompatible client: ${c.reason}`);
      }
    }
  });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 32 * 1024 * 1024 }, (_r, b, done) =>
    done(null, b),
  );
  app.addContentTypeParser(
    ['application/gpx+xml', 'application/xml', 'text/xml', 'text/plain'],
    { parseAs: 'string', bodyLimit: 32 * 1024 * 1024 },
    (_r, b, done) => done(null, b),
  );

  // Home Assistant sensors over MQTT, when set up. Bad settings are logged; the app runs without it.
  let publisher: RidePublisher | null = null;
  if (opts.mqtt) {
    try {
      publisher = new RidePublisher(opts.mqtt, build.version, { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) });
      app.addHook('onClose', () => publisher!.close());
    } catch (e) {
      app.log.error(`mqtt: not started: ${(e as Error).message}`);
    }
  }

  app.get('/api/health', async () => ({
    ok: true,
    version: build.version,
    build,
    ...(opts.mqtt ? { mqtt: publisher?.connected ? 'connected' : 'disconnected' } : {}),
  }));

  // ------------------------------------------------------------ live ride relay
  registerLive(app, publisher ?? undefined);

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

  // ------------------------------------------------------------ setups
  // The whole list is read and written at once: there is one rider, and it keeps clients simple.
  app.get('/api/setups', async () => {
    const stored = await store.readJson<unknown>('setups.json', null);
    return { setups: normaliseSetups(stored), isDefault: stored == null };
  });

  app.put('/api/setups', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const body = req.body as { setups?: unknown } | null;
    if (!body || !Array.isArray(body.setups)) return reply.code(400).send({ error: 'expected { setups: [...] }' });
    const setups = normaliseSetups(body.setups);
    await store.writeJson('setups.json', setups);
    return { setups, isDefault: false };
  });

  // ------------------------------------------------------------- free ride
  // Where the last free ride stopped (docs/world.md). The newest place wins, whatever order devices send them in.
  const readPlace = async (): Promise<WorldPlace | null> => normalisePlace(await store.readJson<unknown>('world-state.json', null));
  app.get('/api/world-state', async () => ({ place: await readPlace() }));
  app.put('/api/world-state', { bodyLimit: 8 * 1024 }, async (req, reply) => {
    const place = normalisePlace(req.body);
    if (!place) return reply.code(400).send({ error: 'not a place in the world' });
    // A device whose clock runs ahead mustn't block later rides.
    place.at = Math.min(place.at, Date.now());
    const stored = await readPlace();
    if (stored && stored.at > place.at) return { place: stored };
    await store.writeJson('world-state.json', place);
    return { place };
  });

  // ------------------------------------------------------------- exploring
  // Which roads are unlocked (docs/world.md). Begins the first time this version runs: rides before that earn nothing.
  const world = builtInWorld();
  const EXPLORATION = 'exploration.json';
  const begun = newExploration(Date.now());
  const readExploration = async (): Promise<Exploration> => normaliseExploration(await store.readJson<unknown>(EXPLORATION, null), world) ?? begun;
  // A damaged file is left alone to be looked at, and must not stop the server.
  if ((await store.readJson<unknown>(EXPLORATION, null).catch(() => 'damaged')) == null) await store.writeJson(EXPLORATION, begun);
  const earningRide = (r: RideIndexEntry): EarningRide => ({
    id: r.id,
    startedAt: Date.parse(r.summary.startTime ?? r.uploadedAt),
    distanceM: r.summary.totalDistanceM ?? 0,
    ascentM: r.summary.totalAscentM ?? 0,
    sections: r.sections,
  });
  const exploring = async (s?: Exploration) =>
    explorationView(
      world,
      s ?? (await readExploration()),
      (await countedRides()).map(earningRide),
      (await loadRides()).map((r) => ({ ...earningRide(r), routeId: r.routeId })),
    );
  app.get('/api/exploration', async () => exploring());
  app.put('/api/exploration', async (req, reply) => {
    const { openAll } = (req.body ?? {}) as { openAll?: unknown };
    if (typeof openAll !== 'boolean') return reply.code(400).send({ error: 'openAll must be true or false' });
    const next = { ...(await readExploration()), openAll };
    await store.writeJson(EXPLORATION, next);
    return exploring(next);
  });
  // One at a time: two devices can't spend the same currency.
  let unlocking: Promise<unknown> = Promise.resolve();
  app.post('/api/exploration/unlock', async (req, reply) => {
    const { road } = (req.body ?? {}) as { road?: unknown };
    if (typeof road !== 'string' || !lockableRoads(world).includes(road)) return reply.code(400).send({ error: 'not a road that can be unlocked' });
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

  // ------------------------------------------------------------- rides
  const readRides = () => store.readJson<RideIndexEntry[]>('rides.json', []);
  const profileFtp = async () => normaliseProfile((await store.readJson<unknown>('profile.json', null)) as never).ftpW;
  /** The ride index; rides stored before career facts existed get them worked out once and saved. */
  const synthetic = syntheticRoutes();
  const loadRouteIndex = () => store.readJson<RouteSummary[]>('routes.json', []);
  let backfilled = false;
  const loadRides = async () => {
    const rides = await readRides();
    if (backfilled) return rides;
    let changed = false;
    const ftp = ftpFor(await profileFtp(), rides);
    // Older rides didn't record their route: match it by name (route rides are named after their route).
    const byName = new Map<string, string>();
    for (const r of [...synthetic, ...(await loadRouteIndex())]) if (!byName.has(r.name)) byName.set(r.name, r.id);
    for (const r of rides) {
      if (!r.routeId && r.name && byName.has(r.name)) {
        r.routeId = byName.get(r.name);
        changed = true;
      }
    }
    for (const r of rides) {
      const factsOk = r.facts && r.facts.v >= FACTS_VERSION && (r.facts.ftpW || !ftp);
      const curveOk = r.curve && (r.curveV ?? 1) >= CURVE_VERSION;
      if (factsOk && curveOk) continue;
      try {
        const a = analyse(new Uint8Array(await store.read(r.file)), ftp);
        r.facts = a.facts;
        r.curve = a.curve;
        r.curveV = a.curveV;
        changed = true;
      } catch (e) {
        app.log.warn({ ride: r.id, err: (e as Error).message }, 'could not work out ride facts');
      }
    }
    if (changed) await store.writeJson('rides.json', rides);
    backfilled = true;
    return rides;
  };

  const minCountedS = opts.minCountedS ?? MIN_COUNTED_S;
  const counts = (r: RideIndexEntry) => (r.summary.totalTimerS ?? 0) >= minCountedS;
  /** Rides that count towards bests, career and totals (false starts left out). */
  const countedRides = async () => (await loadRides()).filter(counts);

  app.post('/api/rides', async (req, reply) => {
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length < 14) return reply.code(400).send({ error: 'expected a FIT file body' });
    const bytes = new Uint8Array(body);
    const summary = decodeFit(bytes);
    if (!summary.ok) return reply.code(422).send({ error: 'invalid FIT file', details: summary.errors });
    const hash = sha256(bytes);
    const rides = await loadRides();
    const dup = rides.find((r) => r.sha256 === hash);
    if (dup) return { ride: dup, duplicate: true, pbs: [] };
    const start = summary.startTime ? new Date(summary.startTime) : new Date();
    const stamp = start.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const id = `${stamp}-${hash.slice(0, 8)}`;
    const file = `fit/${start.getUTCFullYear()}/${String(start.getUTCMonth() + 1).padStart(2, '0')}/${id}.fit`;
    await store.writeAtomic(file, bytes);
    const q = req.query as { name?: string; route?: string; sections?: string };
    const sections = parseSections(q.sections);
    const entry: RideIndexEntry = {
      id,
      file,
      sha256: hash,
      uploadedAt: new Date().toISOString(),
      name: typeof q.name === 'string' ? q.name.slice(0, 120) : undefined,
      routeId: typeof q.route === 'string' && ID_RE.test(q.route) ? q.route : undefined,
      ...(sections.length ? { sections } : {}),
      summary,
      ...analyse(bytes, ftpFor(await profileFtp(), rides)),
      clientVersion: clientVersionOf(req.headers),
      serverVersion: build.version,
    };
    const counted = rides.filter(counts);
    const pbs = counts(entry) ? newBests(counted, entry) : [];
    const before = computeCareer(counted.map(careerRide));
    rides.unshift(entry);
    rides.sort((a, b) => (b.summary.startTime ?? '').localeCompare(a.summary.startTime ?? ''));
    await store.writeJson('rides.json', rides);
    const career = careerDelta(before, computeCareer(rides.filter(counts).map(careerRide)), entry.id);
    const earned: RideEarning | undefined = earnings(world, rides.filter(counts).map(earningRide), (await readExploration()).since).find((e) => e.id === entry.id);
    return reply.code(201).send({ ride: entry, duplicate: false, pbs, career, ...(earned ? { earned } : {}) });
  });

  app.get('/api/rides', async () => ({ rides: await loadRides() }));

  /** The highest heart rate held for a few seconds in any stored ride (to offer as max HR). */
  app.get('/api/stats/max-hr', async () => ({
    best: bestRideHr((await countedRides()).map((r) => ({ id: r.id, date: r.summary.startTime, facts: r.facts }))),
  }));

  /** Level, totals, records (all time and past year) and achievements, worked out from every ride. */
  app.get('/api/career', async () => computeCareer((await countedRides()).map(careerRide)));

  app.get('/api/rides/:id/fit', async (req, reply) => {
    const { id } = req.params as { id: string };
    const ride = (await loadRides()).find((r) => r.id === id);
    if (!ride) return reply.code(404).send({ error: 'not found' });
    return reply
      .header('content-type', 'application/vnd.ant.fit')
      .header('content-disposition', `attachment; filename="neutron-${ride.id}.fit"`)
      .send(await store.read(ride.file));
  });

  app.get('/api/rides/:id/detail', async (req, reply) => {
    const { id } = req.params as { id: string };
    const rides = await loadRides();
    const ride = rides.find((r) => r.id === id);
    if (!ride) return reply.code(404).send({ error: 'not found' });
    const detail = decodeFitDetail(new Uint8Array(await store.read(ride.file)));
    const others = rides.filter((r) => r.id !== id && counts(r));
    return { ride, detail, allTime: bestCurve(others) };
  });

  /**
   * Ghosts for a route: your best ride on it (highest average moving speed over a decent share of the route)
   * and your most recent one, as thinned distance-over-moving-time tracks. In a connected world only the
   * stretches of a ride that followed the course from its start line count (its sections).
   */
  app.get('/api/ghosts', async (req, reply) => {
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

  app.get('/api/stats/curve', async (req) => {
    const days = Number((req.query as { days?: string }).days);
    let rides = await countedRides();
    if (Number.isFinite(days) && days > 0) {
      const since = Date.now() - days * 86400_000;
      rides = rides.filter((r) => r.summary.startTime && Date.parse(r.summary.startTime) >= since);
    }
    return { curve: bestCurve(rides), rides: rides.length };
  });

  app.get('/api/stats/bests', async () => {
    const rides = await countedRides();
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
    const { id } = req.params as { id: string };
    const rides = await loadRides();
    const i = rides.findIndex((r) => r.id === id);
    if (i < 0) return reply.code(404).send({ error: 'not found' });
    const [ride] = rides.splice(i, 1);
    await store.moveToTrash(ride!.file); // recoverable from data/trash
    await store.writeJson('rides.json', rides);
    return { ok: true };
  });

  // -------------------------------------------------------- test rides
  // Rides on the simulator or a replayed trace, with their markers. Kept apart from
  // rides.json, so they never count in stats, bests, career or ghosts.
  const loadTestIndex = () => store.readJson<TestRideSummary[]>('test-rides.json', []);

  app.post('/api/test-rides', { bodyLimit: 32 * 1024 * 1024 }, async (req, reply) => {
    const body = req.body as (RideRecord & { app?: string }) | null;
    if (!body || typeof body.id !== 'string' || !ID_RE.test(body.id)) return reply.code(400).send({ error: 'bad id' });
    if (body.test !== 'sim' && body.test !== 'replay') return reply.code(400).send({ error: 'not a test ride' });
    if (!Array.isArray(body.samples) || !body.stats) return reply.code(400).send({ error: 'bad ride' });
    const { app: appVersion, ...record } = body;
    // Saving the same ride again (notes edited) replaces it.
    await store.writeJson(`test-rides/${record.id}.json`, record);
    const summary = summariseTestRide(record, typeof appVersion === 'string' ? appVersion.slice(0, 80) : undefined);
    const index = (await loadTestIndex()).filter((r) => r.id !== record.id);
    index.unshift(summary);
    index.sort((a, b) => b.startedAt - a.startedAt);
    await store.writeJson('test-rides.json', index);
    return reply.code(201).send({ ride: summary });
  });

  app.get('/api/test-rides', async () => ({ rides: await loadTestIndex() }));

  app.get('/api/test-rides/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const r = await store.readJson<RideRecord | null>(`test-rides/${id}.json`, null);
    return r ?? reply.code(404).send({ error: 'not found' });
  });

  app.delete('/api/test-rides/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const index = await loadTestIndex();
    if (!index.some((r) => r.id === id)) return reply.code(404).send({ error: 'not found' });
    await store.moveToTrash(`test-rides/${id}.json`);
    await store.writeJson('test-rides.json', index.filter((r) => r.id !== id));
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

  // ---------------------------------------------------------- workouts
  const loadWorkoutIndex = () => store.readJson<WorkoutSummary[]>('workouts.json', []);

  app.get('/api/workouts', async () => ({
    workouts: [...BUILTIN_WORKOUTS.map(summariseWorkout), ...(await loadWorkoutIndex())],
  }));

  app.get('/api/workouts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id)) return reply.code(400).send({ error: 'bad id' });
    const b = BUILTIN_WORKOUTS.find((w) => w.id === id);
    if (b) return b;
    const w = await store.readJson<Workout | null>(`workouts/${id}.json`, null);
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
    await store.writeJson(`workouts/${id}.json`, w);
    const index = (await loadWorkoutIndex()).filter((x) => x.id !== id);
    index.unshift(summariseWorkout(w));
    await store.writeJson('workouts.json', index);
    return reply.code(201).send({ workout: summariseWorkout(w) });
  });

  app.delete('/api/workouts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!ID_RE.test(id) || BUILTIN_WORKOUTS.some((w) => w.id === id)) return reply.code(400).send({ error: 'bad id' });
    const index = await loadWorkoutIndex();
    if (!index.some((w) => w.id === id)) return reply.code(404).send({ error: 'not found' });
    await store.moveToTrash(`workouts/${id}.json`);
    await store.writeJson('workouts.json', index.filter((w) => w.id !== id));
    return { ok: true };
  });

  // Work out power curves and career facts for rides stored before they existed.
  await loadRides();

  // ------------------------------------------------------------ client
  if (opts.clientDist && existsSync(opts.clientDist)) {
    await app.register(fastifyStatic, { root: opts.clientDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
      // A missing file (an old build's script after a deploy) is a 404, not the app page: served as
      // the page, a cached app would store HTML under the script's name and never load it.
      if (/\.[a-z0-9]+$/i.test(req.url.split('?')[0]!)) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
