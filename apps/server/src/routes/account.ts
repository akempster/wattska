/** Optional logins: whose data a request is about, signing in and out, and the owner's invites. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccountStatus, AccountUser } from '@wattska/core';
import { AccountError, type Accounts } from '../accounts.ts';
import type { Riders } from '../riders.ts';
import { HOME } from '../riders.ts';
import './context.ts';

// Named when the app was Neutron. A new name would sign everyone out.
const COOKIE = 'neutron_session';
const COOKIE_S = 90 * 86_400;
/** /api/r/<id>/rides: a signed-in rider's own /api/rides. */
const RIDER_URL = /^\/api\/r\/([^/?]+)\//;

/** For Fastify's rewriteUrl: riders' own addresses go to the ordinary routes. The hook below says whose they are. */
export const plainUrl = (url: string): string => url.replace(RIDER_URL, '/api/');

const tokenOf = (req: FastifyRequest) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{20,100})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];

function setCookie(req: FastifyRequest, reply: FastifyReply, token: string | null): void {
  const https = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
  reply.header('set-cookie', `${COOKIE}=${token ?? ''}; Path=/api; Max-Age=${token ? COOKIE_S : 0}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`);
}

/** Another site's page (even on a neighbouring subdomain, which SameSite lets through) can't change anything here, signed in or not. */
function fromElsewhere(req: FastifyRequest): boolean {
  if (req.method === 'GET' || req.method === 'HEAD') return false;
  // The browser's own word for it, where it gives one (over HTTPS): no proxy gets in the way of that.
  const site = req.headers['sec-fetch-site'];
  if (site) return site !== 'same-origin' && site !== 'none';
  const { origin, host } = req.headers;
  if (!origin) return false;
  return !URL.canParse(origin) || new URL(origin).host !== host;
}

/** What a server that requires signing in still answers for everyone: whether it's up, and how to sign in (those routes check for themselves). */
const isOpen = (route: string) => route === '/api/health' || route === '/api/account' || route.startsWith('/api/account/');

/**
 * Give each request its rider. Without a rider in the address it's the home rider, whoever is signed in,
 * or nobody where signing in is `required`.
 */
export function chooseRider(app: FastifyInstance, riders: Riders, accounts: Accounts | null, required: boolean): void {
  app.addHook('onRequest', async (req, reply) => {
    if (fromElsewhere(req)) return reply.code(403).send({ error: 'request from another site refused' });
    const id = RIDER_URL.exec(req.originalUrl)?.[1];
    if (!id) {
      // The route it goes to, not the address as sent, which can be spelled more than one way.
      const route = req.routeOptions.url;
      if (required && route?.startsWith('/api/') && !isOpen(route)) return reply.code(401).send({ error: 'sign in first' });
      req.rider = await riders.get(HOME);
      req.signedOut = !!accounts && !(await accounts.setupNeeded());
      return;
    }
    if (!accounts) return reply.code(404).send({ error: 'logins are not switched on' });
    const token = tokenOf(req);
    const s = await accounts.sessionUser(token);
    if (s?.user.id !== id) return reply.code(401).send({ error: 'sign in again' });
    if (s.renewed) setCookie(req, reply, token!);
    // The owner's data is what was there before logins.
    req.rider = await riders.get(s.user.owner ? HOME : id);
    req.signedIn = true;
  });
}

/** Wrong passwords and codes: after `max` in the window, wait. */
class Failures {
  private readonly at = new Map<string, number[]>();
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  private recent(key: string): number[] {
    const list = (this.at.get(key) ?? []).filter((t) => Date.now() - t < 15 * 60_000);
    if (list.length) this.at.set(key, list);
    else this.at.delete(key);
    return list;
  }
  full = (key: string) => this.recent(key).length >= this.max;
  add = (key: string) => void this.at.set(key, [...this.recent(key), Date.now()]);
  clear = (key: string) => void this.at.delete(key);
}

const text = { type: 'string', maxLength: 1024 } as const;
const body = (...keys: string[]) => ({ schema: { body: { type: 'object', required: keys, properties: Object.fromEntries(keys.map((k) => [k, text])) } }, bodyLimit: 8 * 1024 });

export function accountRoutes(app: FastifyInstance, accounts: Accounts, riders: Riders, required: boolean): void {
  void app.register(async (a) => {
    // Everyone behind the reverse proxy has the same address, so the wider limit is for the whole server.
    const perName = new Failures(5);
    const overall = new Failures(50);
    const busy = (reply: FastifyReply) => reply.code(429).send({ error: 'too many wrong attempts: try again in 15 minutes' });

    a.addHook('onRequest', async (_req, reply) => void reply.header('cache-control', 'no-store'));
    a.setErrorHandler((e: Error & { validation?: unknown }, req, reply) => {
      if (e instanceof AccountError) {
        if (e.status === 403) overall.add('');
        return reply.code(e.status).send({ error: e.message });
      }
      if (e.validation) return reply.code(400).send({ error: e.message });
      req.log.error(e);
      return reply.code(500).send({ error: 'something went wrong' });
    });
    const signIn = async (req: FastifyRequest, reply: FastifyReply, user: AccountUser) => {
      setCookie(req, reply, await accounts.startSession(user.id));
      return { user };
    };
    const me = async (req: FastifyRequest) => (await accounts.sessionUser(tokenOf(req)))?.user ?? null;

    a.get('/api/account', async (req): Promise<AccountStatus> => ({ setupNeeded: await accounts.setupNeeded(), user: await me(req), required }));

    a.post('/api/account/create', body('code', 'username', 'password'), async (req, reply) => {
      if (overall.full('')) return busy(reply);
      const b = req.body as { code: string; username: string; password: string };
      const user = await accounts.create(b.code, b.username.trim().toLowerCase(), b.password);
      return signIn(req, reply.code(201), user);
    });

    a.post('/api/account/sign-in', body('username', 'password'), async (req, reply) => {
      const b = req.body as { username: string; password: string };
      const name = b.username.trim().toLowerCase();
      if (perName.full(name) || overall.full('')) return busy(reply);
      const user = await accounts.checkPassword(name, b.password);
      if (!user) {
        perName.add(name);
        overall.add('');
        return reply.code(401).send({ error: 'wrong username or password' });
      }
      perName.clear(name);
      return signIn(req, reply, user);
    });

    a.post('/api/account/reset', body('code', 'password'), async (req, reply) => {
      if (overall.full('')) return busy(reply);
      const b = req.body as { code: string; password: string };
      const user = await accounts.resetPassword(b.code, b.password);
      perName.clear(user.username);
      return signIn(req, reply, user);
    });

    a.post('/api/account/sign-out', async (req, reply) => {
      const token = tokenOf(req);
      if (token) await accounts.endSession(token);
      setCookie(req, reply, null);
      return { ok: true };
    });

    a.post('/api/account/password', body('current', 'next'), async (req, reply) => {
      const u = await me(req);
      if (!u) return reply.code(401).send({ error: 'sign in again' });
      if (perName.full(u.username)) return busy(reply);
      const b = req.body as { current: string; next: string };
      if (!(await accounts.checkPassword(u.username, b.current))) {
        perName.add(u.username);
        return reply.code(403).send({ error: 'the current password is wrong' });
      }
      await accounts.setPassword(u.id, b.next, tokenOf(req));
      return { ok: true };
    });

    // ---------------------------------------------------------- the owner's part
    void a.register(async (o) => {
      o.addHook('onRequest', async (req, reply) => {
        const u = await me(req);
        if (!u?.owner) return reply.code(u ? 403 : 401).send({ error: u ? 'only the owner can do that' : 'sign in again' });
      });
      o.get('/api/account/riders', async () => accounts.list());
      o.post('/api/account/invites', async (req, reply) => {
        const { note } = (req.body ?? {}) as { note?: unknown };
        return reply.code(201).send({ code: await accounts.invite(typeof note === 'string' ? note : undefined) });
      });
      o.delete('/api/account/invites/:id', async (req) => {
        await accounts.cancelInvite((req.params as { id: string }).id);
        return { ok: true };
      });
      o.post('/api/account/riders/:id/reset', async (req, reply) => {
        const { id } = req.params as { id: string };
        const code = await accounts.resetCode((u) => u.id === id);
        return code ? { code } : reply.code(404).send({ error: 'no such rider' });
      });
      o.post('/api/account/riders/:id/blocked', async (req, reply) => {
        const { blocked } = (req.body ?? {}) as { blocked?: unknown };
        if (typeof blocked !== 'boolean') return reply.code(400).send({ error: 'blocked must be true or false' });
        const { id } = req.params as { id: string };
        const done = await accounts.setBlocked(id, blocked);
        if (done) await riders.setBlocked(id, blocked);
        return done ? { ok: true } : reply.code(404).send({ error: 'no such rider, or the owner' });
      });
    });
  });
}
