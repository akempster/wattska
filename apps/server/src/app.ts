/**
 * The server: version headers, body parsers, MQTT, the API (one file per area in routes/) and the app itself.
 */
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { type BuildInfo, checkCompatibility, MIN_COUNTED_S, SOURCE_URL } from '@wattska/core';
import { registerDerny } from './derny.ts';
import { registerLive } from './live.ts';
import type { OwnHubOptions } from './ownhub.ts';
import { RidePublisher, type MqttOptions } from './mqtt.ts';
import { clientVersionOf, type Ctx } from './routes/context.ts';
import { explorationRoutes } from './routes/exploration.ts';
import { ghostRoutes } from './routes/ghosts.ts';
import { joiningRoutes } from './routes/joining.ts';
import { libraryRoutes } from './routes/library.ts';
import { ownhubRoutes } from './routes/ownhub.ts';
import { profileRoutes } from './routes/profile.ts';
import { rideRoutes } from './routes/rides.ts';
import { testRideRoutes } from './routes/testRides.ts';
import { Accounts } from './accounts.ts';
import { type Rider, HOME, Riders } from './riders.ts';
import { accountRoutes, chooseRider, plainUrl } from './routes/account.ts';

export type { PersonalBest, RideIndexEntry } from './rideIndex.ts';

export interface AppOptions {
  dataDir: string;
  clientDist?: string;
  logger?: boolean;
  /** Version and build metadata; tests use a fixed placeholder. */
  build?: BuildInfo;
  /** Where this version's source code is, for the link in the app (default: Wattska's own). */
  sourceUrl?: string;
  /** Rides shorter than this (s) are false starts (default MIN_COUNTED_S; the end-to-end tests ride shorter). */
  minCountedS?: number;
  /**
   * Optional logins (docs/logins.md); absent = off. While there are no accounts yet, it's told the code
   * that makes the first one. `required`: nobody gets anything without signing in.
   */
  logins?: { required?: boolean; setupCode(code: string): void } | null;
  /** Publish the live ride to an MQTT broker for Home Assistant; absent = off. */
  mqtt?: MqttOptions | null;
  /** For links to OwnHub; tests replace its fetch. */
  ownhub?: OwnHubOptions;
}

const VERSION_HEADER = 'x-wattska-version';

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 1024 * 1024,
    // A long ride's roads and difficulty come in its upload's address, which can pass Node's 16 kB.
    http: { maxHeaderSize: 128 * 1024 },
    rewriteUrl: (req) => plainUrl(req.url ?? '/'),
  });
  const riders = new Riders(opts.dataDir, opts.minCountedS ?? MIN_COUNTED_S, app.log, opts.ownhub);
  app.addHook('onClose', () => riders.close());
  const { store } = await riders.get(HOME);
  const accounts = opts.logins ? new Accounts(store) : null;
  app.decorateRequest('rider', null as unknown as Rider);
  app.decorateRequest('signedOut', false);
  app.decorateRequest('signedIn', false);
  const build: BuildInfo = opts.build ?? {
    version: '0.0.0-test',
    base: '0.0.0',
    commit: null,
    dirty: false,
    builtAt: new Date(0).toISOString(),
  };
  app.log.info({ build }, `wattska server ${build.version}`);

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

  chooseRider(app, riders, accounts, !!opts.logins?.required);
  if (accounts) {
    accountRoutes(app, accounts, riders, !!opts.logins!.required);
    const code = await accounts.newSetupCode();
    if (code) opts.logins!.setupCode(code);
    await riders.openLinked((await accounts.list()).riders.filter((r) => r.blocked).map((r) => r.id));
  }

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
    source: opts.sourceUrl ?? SOURCE_URL,
    ...(opts.mqtt ? { mqtt: publisher?.connected ? 'connected' : 'disconnected' } : {}),
  }));

  // ------------------------------------------------------------ live ride relay
  registerLive(app, publisher ?? undefined);
  registerDerny(app);

  const ctx: Ctx = { build };
  profileRoutes(app);
  explorationRoutes(app);
  rideRoutes(app, ctx);
  joiningRoutes(app, ctx);
  ghostRoutes(app);
  testRideRoutes(app);
  libraryRoutes(app);
  ownhubRoutes(app);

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
