import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, encodeFit, RideEngine, type RiderProfile, syntheticRoutes } from '@neutron/core';
import { buildApp } from '../src/app.ts';
import { isLinked, OwnHubLink, ownhubUrl } from '../src/ownhub.ts';
import type { RideIndex, RideIndexEntry } from '../src/rideIndex.ts';
import { sha256, Store } from '../src/store.ts';

const TOKEN = `own_${'t'.repeat(43)}`;
const URL_ = 'https://ownhub.example.org';
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
type Type = 'weight' | 'ftp' | 'maxHr';

/** Stands in for OwnHub: enough of its sync API to talk to. */
class FakeOwnHub {
  scopes = ['weight:read', 'weight:write', 'cycling:read', 'cycling:write'];
  values: Record<Type, { value: number; at: string }[]> = { weight: [], ftp: [], maxHr: [] };
  rides: { sha: string; name: string | null; replaces: string[] }[] = [];
  seen: { url: string; auth: string | null; redirect?: string }[] = [];
  down = false;
  /** What it calls itself, and the token it takes. */
  app = 'ownhub';
  token = TOKEN;
  off: Type[] = [];
  refuse: string | null = null;
  fetch = (async (input: string, init: RequestInit = {}) => {
    const u = new URL(input);
    const auth = new Headers(init.headers).get('authorization');
    this.seen.push({ url: input, auth, redirect: init.redirect });
    if (this.down) throw new TypeError('fetch failed');
    const send = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (u.pathname === '/api/sync/version') return send(200, { app: this.app, versions: [1] });
    if (auth !== `Bearer ${this.token}`) return send(401, { error: 'the token is wrong or was revoked' });
    if (u.pathname === '/api/sync/v1/profile') {
      const newest = (t: Type) => [...this.values[t]].sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
      const types = (['weight', 'ftp', 'maxHr'] as const).filter((t) => !this.off.includes(t));
      return send(200, { user: 'sam', scopes: this.scopes, values: Object.fromEntries(types.map((t) => [t, newest(t)])) });
    }
    if (u.pathname === '/api/sync/v1/values') {
      const { type, value, at } = JSON.parse(init.body as string) as { type: Type; value: number; at: string };
      if (this.off.includes(type)) return send(409, { error: `${type} is switched off in OwnHub` });
      this.values[type].push({ value, at });
      return send(201, { id: 'x', duplicate: false });
    }
    const sha = sha256(init.body as Uint8Array);
    if (this.refuse === sha) return send(422, { error: 'this FIT file can’t be read' });
    this.rides.push({ sha, name: u.searchParams.get('name'), replaces: u.searchParams.get('replaces')?.split(',') ?? [] });
    return send(201, { id: sha, duplicate: false });
  }) as unknown as typeof fetch;
}

let dir: string;
let store: Store;
let rides: RideIndexEntry[];
let hub: FakeOwnHub;
let link: OwnHubLink;
const quiet = { info: () => {}, warn: () => {} };
const open = () => new OwnHubLink(store, { countedRides: async () => rides } as unknown as RideIndex, quiet, { fetch: hub.fetch });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'neutron-ownhub-'));
  store = new Store(dir);
  await store.init();
  rides = [];
  hub = new FakeOwnHub();
  link = open();
});
afterEach(async () => {
  await link.close();
  await rm(dir, { recursive: true, force: true });
});

async function ride(name: string, parts?: RideIndexEntry[]): Promise<RideIndexEntry> {
  const bytes = new TextEncoder().encode(`ride ${name}`);
  const file = `fit/${name}.fit`;
  await store.writeAtomic(file, bytes);
  return { id: name, file, sha256: sha256(bytes), uploadedAt: '', name, summary: {} as never, ...(parts ? { joined: parts } : {}) };
}
const stored = () => store.readJson<RiderProfile>('profile.json', DEFAULT_PROFILE);
const profile = (p: Partial<RiderProfile>) => store.writeJson('profile.json', { ...DEFAULT_PROFILE, ...p });
const linked = async () => {
  await link.link(URL_, TOKEN);
  await link.syncNow();
};

describe('without a link', () => {
  it('nothing is sent, and the whole profile saves as it always did', async () => {
    await link.open();
    rides = [await ride('a')];
    await link.saveProfile({ ...DEFAULT_PROFILE, riderMassKg: 71, ftpW: 240 }, null);
    expect(await stored()).toMatchObject({ riderMassKg: 71, ftpW: 240 });
    await link.fresh();
    await link.syncNow();
    expect(hub.seen).toEqual([]);
    expect(await link.status()).toEqual({ linked: false });
  });
});

describe('linking', () => {
  it('takes only an encrypted address, or one on this machine', () => {
    expect(ownhubUrl(' https://ownhub.example.org/m/cycling ')).toBe('https://ownhub.example.org');
    expect(ownhubUrl('http://ownhub:8790')).toBe('http://ownhub:8790');
    for (const bad of ['http://ownhub.example.org', 'ownhub.example.org', 'file:///etc/passwd', 'https://a:b@example.org', undefined]) expect(() => ownhubUrl(bad)).toThrow();
  });

  it('keeps the token to itself, and private on disk', async () => {
    await linked();
    expect(JSON.stringify(await link.status())).not.toContain(TOKEN);
    expect((await stat(join(dir, 'ownhub.json'))).mode & 0o777).toBe(0o600);
    expect(hub.seen.every((r) => r.redirect === 'error')).toBe(true);
    expect(hub.seen.find((r) => r.url.endsWith('/version'))!.auth).toBeNull();
  });

  it('refuses a wrong token, or an address with no OwnHub, and stays unlinked', async () => {
    await expect(link.link(URL_, `own_${'x'.repeat(43)}`)).rejects.toThrow(/token/);
    hub.down = true;
    await expect(link.link(URL_, TOKEN)).rejects.toThrow(/reached/);
    expect(await link.status()).toEqual({ linked: false });
  });

  it('uses what OwnHub has, and gives it what it lacks', async () => {
    await profile({ riderMassKg: 82, ftpW: 230 });
    hub.values.weight.push({ value: 79.96, at: ago(48) });
    await linked();
    expect(await stored()).toMatchObject({ riderMassKg: 80, ftpW: 230 });
    expect(hub.values.ftp.map((v) => v.value)).toEqual([230]);
    expect(hub.values.weight).toHaveLength(1);
  });

  it('never sends the placeholder weight', async () => {
    await profile({});
    await linked();
    expect(hub.values.weight).toEqual([]);
  });
});

describe('body values', () => {
  it('go to whichever side has the older one', async () => {
    await profile({ riderMassKg: 82, ftpW: 230 });
    hub.values.weight.push({ value: 80, at: ago(48) });
    await linked();
    await link.saveProfile({ ...(await stored()), ftpW: 245 }, ['ftpW']);
    await link.syncNow();
    expect(hub.values.ftp.at(-1)!.value).toBe(245);
    hub.values.weight.push({ value: 79.2, at: new Date().toISOString() });
    await link.syncNow();
    expect(await stored()).toMatchObject({ riderMassKg: 79.2, ftpW: 245 });
  });

  it('ignores a stale weight from a device that didn’t change it', async () => {
    hub.values.weight.push({ value: 79, at: ago(1) });
    await linked();
    await link.saveProfile({ ...DEFAULT_PROFILE, riderMassKg: 85, jerseyColour: '#112233' }, []);
    await link.saveProfile({ ...DEFAULT_PROFILE, riderMassKg: 85, jerseyColour: '#112233' }, null);
    await link.syncNow();
    expect(await stored()).toMatchObject({ riderMassKg: 79, jerseyColour: '#112233' });
    expect(hub.values.weight).toHaveLength(1);
  });

  it('keep an edit made while OwnHub is away, over a restart', async () => {
    await linked();
    hub.down = true;
    await link.saveProfile({ ...DEFAULT_PROFILE, ftpW: 250 }, ['ftpW']);
    await link.syncNow();
    expect(await link.status()).toMatchObject({ waiting: 1, error: expect.stringMatching(/reached/) });
    await link.close();
    hub.down = false;
    link = open();
    await link.open();
    await link.syncNow();
    expect(hub.values.ftp.map((v) => v.value)).toEqual([250]);
    expect(await link.status()).toMatchObject({ waiting: 0 });
    expect(await link.status()).not.toHaveProperty('error');
  });

  it('clearing FTP here sends nothing and isn’t undone by the old one', async () => {
    hub.values.ftp.push({ value: 240, at: ago(5) });
    await linked();
    const { ftpW: _, ...rest } = await stored();
    await link.saveProfile(rest, ['ftpW']);
    await link.syncNow();
    expect((await stored()).ftpW).toBeUndefined();
    expect(hub.values.ftp).toHaveLength(1);
  });
});

describe('rides', () => {
  it('sends the ones from before the link, oldest first, each once', async () => {
    const [a, b] = [await ride('a'), await ride('b')];
    rides = [b, a];
    await linked();
    expect(hub.rides.map((r) => r.name)).toEqual(['a', 'b']);
    rides = [await ride('c'), ...rides];
    await link.syncNow();
    await link.syncNow();
    expect(hub.rides.map((r) => r.name)).toEqual(['a', 'b', 'c']);
    expect(await link.status()).toMatchObject({ sent: 3, waiting: 0 });
  });

  it('follows a join, a split, and joining again', async () => {
    const [a, b] = [await ride('a'), await ride('b')];
    rides = [b, a];
    await linked();
    const j = await ride('j', [a, b]);
    rides = [j];
    await link.syncNow();
    expect(hub.rides.at(-1)).toMatchObject({ name: 'j', replaces: [a.sha256, b.sha256] });
    rides = [b, a];
    await link.syncNow();
    expect(hub.rides.slice(-2)).toMatchObject([{ name: 'a', replaces: [j.sha256] }, { name: 'b', replaces: [] }]);
    rides = [j];
    await link.syncNow();
    expect(hub.rides.at(-1)).toMatchObject({ name: 'j', replaces: [a.sha256, b.sha256] });
  });

  it('goes on past one that OwnHub refuses, or whose file is gone', async () => {
    const [a, b, c] = [await ride('a'), await ride('b'), await ride('c')];
    rides = [c, b, a];
    hub.refuse = a.sha256;
    await store.remove(b.file);
    await linked();
    expect(hub.rides.map((r) => r.name)).toEqual(['c']);
    expect(await link.status()).toMatchObject({ sent: 1, waiting: 0, refused: 2 });
  });

  it('go on while weight is switched off in OwnHub', async () => {
    await profile({ riderMassKg: 82 });
    await linked();
    hub.off = ['weight'];
    await link.saveProfile({ ...DEFAULT_PROFILE, riderMassKg: 81 }, ['riderMassKg']);
    rides = [await ride('a')];
    await link.syncNow();
    expect(hub.rides).toHaveLength(1);
    expect(await link.status()).toMatchObject({ waiting: 1, error: expect.stringMatching(/switched off/) });
  });

  it('stay here when the token may only read', async () => {
    hub.scopes = ['weight:read', 'cycling:read'];
    rides = [await ride('a')];
    await linked();
    expect(hub.rides).toEqual([]);
    expect(await link.status()).toMatchObject({ waiting: 0 });
  });
});

describe('with logins', () => {
  it('each rider has their own link, and the owner’s is only for the owner', async () => {
    let code = '';
    const make = () => buildApp({ dataDir: dir, logins: { setupCode: (c) => (code = c) }, ownhub: { fetch: hub.fetch, intervalMs: 100 } });
    let app = await make();
    type Who = { id: string; cookie: string } | null;
    const ask = (who: Who, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) =>
      app.inject({ method, url: who ? path.replace('/api/', `/api/r/${who.id}/`) : path, ...(payload ? { payload } : {}), headers: { ...(who ? { cookie: who.cookie } : {}), ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) } });
    const join_ = async (c: string, username: string): Promise<NonNullable<Who>> => {
      const r = await app.inject({ method: 'POST', url: '/api/account/create', payload: { code: c, username, password: 'a long enough password' } });
      return { id: r.json().user.id, cookie: String(r.headers['set-cookie']).split(';')[0]! };
    };
    const fit = (watts: number): Buffer => {
      const eng = new RideEngine({ route: syntheticRoutes()[0]!, profile: DEFAULT_PROFILE });
      let t = Date.UTC(2026, 11, 1, 9) + watts * 3_600_000;
      eng.start(t);
      for (const end = t + 150_000; t < end; ) {
        t += 250;
        eng.pushTelemetry({ powerW: watts }, t);
        eng.tick(t);
      }
      return Buffer.from(encodeFit(eng.finish(t)));
    };
    const settled = async (who: Who) => expect.poll(async () => (await ask(who, 'GET', '/api/ownhub')).json()).toMatchObject({ syncing: false, waiting: 0 });

    expect((await ask(null, 'POST', '/api/rides?name=before&signedOut=1', fit(150))).statusCode).toBe(201);
    const owner = await join_(code, 'alice');
    const link = { url: URL_, token: TOKEN };
    for (const m of ['PUT', 'DELETE'] as const) expect((await ask(null, m, '/api/ownhub', m === 'PUT' ? link : undefined)).statusCode).toBe(403);
    expect((await ask(owner, 'PUT', '/api/ownhub', link)).statusCode).toBe(200);
    expect((await ask(null, 'GET', '/api/ownhub')).json()).toEqual({ linked: false, signIn: true });

    await ask(null, 'POST', '/api/rides?name=signed-out', fit(160));
    await ask(owner, 'POST', '/api/rides?name=signed-in', fit(170));
    await ask(owner, 'POST', '/api/rides?name=sent-later&signedOut=1', fit(175)); // ridden signed out, offline
    const p = (await ask(owner, 'GET', '/api/profile')).json().profile;
    await ask(null, 'PUT', '/api/profile?changed=riderMassKg', { ...p, riderMassKg: 60 });
    await settled(owner);
    expect(hub.rides.map((r) => r.name)).toEqual(['before', 'signed-in']);
    expect(hub.values.weight).toEqual([]);
    expect((await ask(owner, 'GET', '/api/profile')).json().profile.riderMassKg).toBe(60);
    expect((await ask(owner, 'GET', '/api/ownhub')).json()).toMatchObject({ sent: 2, signedOut: 2 });

    const invite = (await app.inject({ method: 'POST', url: '/api/account/invites', headers: { cookie: owner.cookie }, payload: { note: 'Bob' } })).json().code;
    const bob = await join_(invite, 'bob');
    expect((await ask(bob, 'GET', '/api/ownhub')).json()).toEqual({ linked: false });
    await ask(bob, 'PUT', '/api/ownhub', link);
    await settled(bob);
    // A ride of Bob's that couldn't be sent goes after a restart, without him opening the app.
    hub.down = true;
    await ask(bob, 'POST', '/api/rides?name=bobs', fit(180));
    await app.close();
    hub.down = false;
    app = await make();
    await expect.poll(() => hub.rides.map((r) => r.name)).toEqual(['before', 'signed-in', 'bobs']);

    // Blocked: his link stops at once, and stays stopped after a restart. Unblocked: it carries on, either way.
    const block = async (blocked: boolean) =>
      expect((await app.inject({ method: 'POST', url: `/api/account/riders/${bob.id}/blocked`, headers: { cookie: owner.cookie }, payload: { blocked } })).statusCode).toBe(200);
    const names = () => hub.rides.map((r) => r.name);
    const quiet = async () => {
      const asked = hub.seen.length;
      await new Promise((r) => setTimeout(r, 400));
      expect(hub.seen.length).toBe(asked);
    };
    await settled(owner);
    await settled(bob);
    await ask(owner, 'DELETE', '/api/ownhub'); // so any request is Bob's
    hub.down = true;
    await ask(bob, 'POST', '/api/rides?name=waiting', fit(190));
    await expect.poll(async () => (await ask(bob, 'GET', '/api/ownhub')).json()).toMatchObject({ syncing: false, waiting: 1 });
    await block(true);
    hub.down = false;
    await quiet();
    await block(false);
    await expect.poll(names).toContain('waiting');
    await block(true);
    await app.close();
    app = await make();
    await quiet();
    const before = hub.seen.length;
    await block(false);
    await expect.poll(() => hub.seen.length).toBeGreaterThan(before);
    await app.close();
  });
});

describe('from when it was called Nucleus', () => {
  const OLD_TOKEN = `nuc_${'t'.repeat(43)}`;

  it('a saved link carries on, still private, and sends nothing twice', async () => {
    hub.token = OLD_TOKEN;
    rides = [await ride('one')];
    await link.link(URL_, OLD_TOKEN);
    await link.syncNow();
    await link.close();
    await rename(join(dir, 'ownhub.json'), join(dir, 'nucleus.json')); // as the old version left it
    rides = [await ride('two'), ...rides];
    link = open();
    await link.open();
    await link.syncNow();
    expect(await link.status()).toMatchObject({ linked: true, url: URL_, sent: 2, waiting: 0 });
    expect(hub.rides.map((r) => r.name)).toEqual(['one', 'two']);
    expect((await stat(join(dir, 'ownhub.json'))).mode & 0o777).toBe(0o600);
    await expect(stat(join(dir, 'nucleus.json'))).rejects.toThrow();
    await link.unlink();
    await link.close();
    link = open();
    await link.open();
    expect(await link.status()).toEqual({ linked: false });
  });

  it('one that hasn’t been renamed yet can still be linked', async () => {
    hub.app = 'nucleus';
    hub.token = OLD_TOKEN;
    await link.link(URL_, OLD_TOKEN);
    expect(await link.status()).toMatchObject({ linked: true });
  });

  it('a rider’s old link is opened when the server starts', async () => {
    const theirs = new Store(join(dir, 'riders', 'sam'));
    expect(await isLinked(theirs)).toBe(false);
    await theirs.writeJson('nucleus.json', {}, 0o600);
    expect(await isLinked(theirs)).toBe(true);
  });
});

it('unlinking stops everything and forgets the token, but keeps the profile', async () => {
  hub.values.weight.push({ value: 79, at: ago(1) });
  await linked();
  await link.unlink();
  const calls = hub.seen.length;
  rides = [await ride('a')];
  await link.saveProfile({ ...(await stored()), riderMassKg: 78 }, null);
  await link.syncNow();
  expect(hub.seen).toHaveLength(calls);
  expect(await stored()).toMatchObject({ riderMassKg: 78 });
  await expect(stat(join(dir, 'ownhub.json'))).rejects.toThrow();
});
