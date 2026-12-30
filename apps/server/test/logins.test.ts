import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, encodeFit, RideEngine, syntheticRoutes } from '@wattska/core';
import { buildApp } from '../src/app.ts';
import { loginsSetting } from '../src/setting.ts';

const PW = 'a long enough password';
let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let setup = '';

type Who = { id: string; cookie: string } | null;
async function ask(who: Who, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object | Buffer, headers: Record<string, string> = {}) {
  const url = who && !path.startsWith('/api/account') ? path.replace('/api/', `/api/r/${who.id}/`) : path;
  return app.inject({ method, url, ...(payload ? { payload } : {}), headers: { ...(who ? { cookie: who.cookie } : {}), ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}), ...headers } });
}
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
async function make(code: string, username: string): Promise<NonNullable<Who>> {
  const r = await ask(null, 'POST', '/api/account/create', { code, username, password: PW });
  expect(r.statusCode).toBe(201);
  return { id: r.json().user.id, cookie: cookieOf(r) };
}
function fit(watts: number, day: number): Buffer {
  const eng = new RideEngine({ route: syntheticRoutes()[0]!, profile: DEFAULT_PROFILE });
  let t = Date.UTC(2026, 11, day, 9);
  eng.start(t);
  for (const end = t + 150_000; t < end; ) {
    t += 250;
    eng.pushTelemetry({ powerW: watts }, t);
    eng.tick(t);
  }
  return Buffer.from(encodeFit(eng.finish(t)));
}

let owner: NonNullable<Who>;
let guest: NonNullable<Who>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wattska-l-'));
  // A server from before logins, with a ride and a profile on it.
  app = await buildApp({ dataDir: dir });
  expect((await ask(null, 'POST', '/api/rides', fit(150, 1))).statusCode).toBe(201);
  await ask(null, 'PUT', '/api/profile', { ...DEFAULT_PROFILE, ftpW: 111 });
  await app.close();
  app = await buildApp({ dataDir: dir, logins: { setupCode: (c) => (setup = c) } });
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

describe('logins', () => {
  it('are off unless switched on, and then nothing has changed', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-l-'));
    const off = await buildApp({ dataDir: d });
    expect((await off.inject('/api/account')).statusCode).toBe(404);
    expect((await off.inject('/api/rides')).json()).toEqual({ rides: [] });
    // A device still signed in from before they were switched off must not reach the home rider's data.
    expect((await off.inject('/api/r/00000000-0000-4000-8000-000000000000/rides')).statusCode).toBe(404);
    await off.close();
    await rm(d, { recursive: true, force: true });
  });

  it('start with an owner, made with the code from the log, who has the data already there', async () => {
    expect((await ask(null, 'GET', '/api/account')).json()).toEqual({ setupNeeded: true, user: null, required: false });
    const bad = await ask(null, 'POST', '/api/account/create', { code: 'AAAA-BBBB-CCCC', username: 'alice', password: PW });
    expect(bad.statusCode).toBe(403);
    for (const [username, password] of [['a', PW], ['alice', 'short']] as const) expect((await ask(null, 'POST', '/api/account/create', { code: setup, username, password })).statusCode).toBe(400);
    owner = await make(setup.toLowerCase().replaceAll('-', ' '), 'Alice');
    expect((await ask(owner, 'GET', '/api/account')).json()).toEqual({ setupNeeded: false, user: { id: owner.id, username: 'alice', owner: true }, required: false });
    const rides = (await ask(null, 'GET', '/api/rides')).json();
    expect(rides.rides).toHaveLength(1);
    expect((await ask(owner, 'GET', '/api/rides')).json()).toEqual(rides);
    // The code can't be used twice.
    expect((await ask(null, 'POST', '/api/account/create', { code: setup, username: 'eve', password: PW })).statusCode).toBe(403);
  });

  it('give an invited rider their own data, apart from everyone else in both directions', async () => {
    const code = (await ask(owner, 'POST', '/api/account/invites', { note: 'Bob' })).json().code;
    guest = await make(code, 'bob');
    expect((await ask(null, 'POST', '/api/account/create', { code, username: 'eve', password: PW })).statusCode).toBe(403);
    expect((await ask(guest, 'GET', '/api/rides')).json()).toEqual({ rides: [] });
    expect((await ask(guest, 'GET', '/api/profile')).json().isDefault).toBe(true);

    const id = (await ask(guest, 'POST', '/api/rides', fit(250, 2))).json().ride.id;
    await ask(guest, 'PUT', '/api/profile', { ...DEFAULT_PROFILE, ftpW: 222 });
    await ask(guest, 'PUT', '/api/setups', { setups: [{ id: 'bobs', name: 'Bobs' }] });
    await ask(guest, 'PUT', '/api/exploration', { openAll: true });
    await ask(guest, 'POST', '/api/routes', undefined);
    expect((await ask(guest, 'GET', '/api/career')).json().totals.rides).toBe(1);

    for (const who of [null, owner]) {
      expect((await ask(who, 'GET', '/api/rides')).json().rides).toHaveLength(1);
      expect((await ask(who, 'GET', '/api/profile')).json().profile.ftpW).toBe(111);
      expect((await ask(who, 'GET', '/api/setups')).json().isDefault).toBe(true);
      expect((await ask(who, 'GET', '/api/exploration')).json().openAll).toBeFalsy();
      for (const path of [`/api/rides/${id}/fit`, `/api/rides/${id}/detail`]) expect((await ask(who, 'GET', path)).statusCode).toBe(404);
      expect((await ask(who, 'DELETE', `/api/rides/${id}`)).statusCode).toBe(404);
    }
    expect((await ask(guest, 'GET', `/api/rides/${id}/fit`)).statusCode).toBe(200);
  });

  it("refuse a request for a rider who isn't signed in, rather than using anyone else's data", async () => {
    for (const who of [{ id: guest.id, cookie: '' }, { id: guest.id, cookie: owner.cookie }, { id: owner.id, cookie: guest.cookie }, { id: guest.id, cookie: `neutron_session=${'x'.repeat(43)}` }]) {
      expect((await ask(who, 'GET', '/api/rides')).statusCode).toBe(401);
      expect((await ask(who, 'POST', '/api/rides', fit(300, 3))).statusCode).toBe(401);
      expect((await ask(who, 'PUT', '/api/profile', { ftpW: 999 })).statusCode).toBe(401);
    }
    expect((await ask(null, 'GET', '/api/rides')).json().rides).toHaveLength(1);
    // Without a rider in the address it's the home rider, whatever cookie comes along.
    expect((await app.inject({ url: '/api/profile', headers: { cookie: guest.cookie } })).json().profile.ftpW).toBe(111);
  });

  it("refuse changes sent from another site's page", async () => {
    const from = (origin: string) => ({ origin, host: 'wattska.example.org' });
    expect((await ask(guest, 'PUT', '/api/exploration', { openAll: false }, from('https://other.example.org'))).statusCode).toBe(403);
    expect((await ask(guest, 'POST', '/api/account/sign-out', undefined, from('null'))).statusCode).toBe(403);
    // Nor without signing in: the same page could be open to anyone at home.
    expect((await ask(null, 'POST', '/api/routes', undefined, from('https://other.example.org'))).statusCode).toBe(403);
    expect((await ask(null, 'PUT', '/api/exploration', { openAll: false }, from('https://wattska.example.org'))).statusCode).toBe(200);
    expect((await ask(guest, 'PUT', '/api/exploration', { openAll: false }, from('https://wattska.example.org'))).statusCode).toBe(200);
    const site = (s: string) => ({ ...from('https://wattska.example.org'), host: 'behind-a-proxy:8787', 'sec-fetch-site': s });
    expect((await ask(guest, 'PUT', '/api/exploration', { openAll: false }, site('same-site'))).statusCode).toBe(403);
    expect((await ask(guest, 'PUT', '/api/exploration', { openAll: false }, site('same-origin'))).statusCode).toBe(200);
  });

  it('keep live rides apart', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;
    const eng = new RideEngine({ route: syntheticRoutes()[0]!, profile: DEFAULT_PROFILE });
    eng.start(0);
    const frame = { v: 1, snap: eng.snapshot(1000), ftpW: null, hud: [], standUp: null, standUpScore: null };
    let seen = '';
    const req = get({ port, host: '127.0.0.1', path: '/api/live/stream' }, (res) => res.on('data', (c) => (seen += c)));
    await expect.poll(() => seen).toContain('retry');
    expect((await ask(guest, 'POST', '/api/live', frame)).statusCode).toBe(204);
    expect((await ask(guest, 'GET', '/api/live')).json().frame).not.toBeNull();
    for (const who of [null, owner]) expect((await ask(who, 'GET', '/api/live')).json().frame).toBeNull();
    await ask(owner, 'POST', '/api/live', frame); // the owner's is the home rider's
    await expect.poll(() => seen).toContain('event: frame');
    expect(seen.match(/event: frame/g)).toHaveLength(1);
    req.destroy();
  });

  it('sign in and out; the cookie is out of scripts\' reach, and only for HTTPS when that is in use', async () => {
    const r = await ask(null, 'POST', '/api/account/sign-in', { username: 'BOB ', password: PW }, { 'x-forwarded-proto': 'https' });
    expect(r.statusCode).toBe(200);
    expect(String(r.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict; Secure$/);
    const second = { id: guest.id, cookie: cookieOf(r) };
    expect((await ask(second, 'GET', '/api/rides')).statusCode).toBe(200);
    await ask(second, 'POST', '/api/account/sign-out');
    expect((await ask(second, 'GET', '/api/rides')).statusCode).toBe(401);
    expect((await ask(guest, 'GET', '/api/rides')).statusCode).toBe(200); // the first device still is
  });

  it('change and reset passwords, ending the other sign-ins', async () => {
    const other = { id: guest.id, cookie: cookieOf(await ask(null, 'POST', '/api/account/sign-in', { username: 'bob', password: PW })) };
    expect((await ask(guest, 'POST', '/api/account/password', { current: 'wrong wrong wrong', next: `${PW} 2` })).statusCode).toBe(403);
    expect((await ask(guest, 'POST', '/api/account/password', { current: PW, next: `${PW} 2` })).statusCode).toBe(200);
    expect((await ask(other, 'GET', '/api/rides')).statusCode).toBe(401);
    expect((await ask(guest, 'GET', '/api/rides')).statusCode).toBe(200);

    // The owner can hand out a code; it works once.
    const { code } = (await ask(owner, 'POST', `/api/account/riders/${guest.id}/reset`)).json();
    const r = await ask(null, 'POST', '/api/account/reset', { code, password: PW });
    expect(r.json().user.username).toBe('bob');
    guest = { id: guest.id, cookie: cookieOf(r) };
    expect((await ask(null, 'POST', '/api/account/reset', { code, password: PW })).statusCode).toBe(403);
    // So can the command line, while the server runs.
    const out = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../src/accountCli.ts', import.meta.url)), 'reset', 'alice'], { env: { ...process.env, WATTSKA_DATA_DIR: dir } });
    const mine = /[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(out.stdout)![0];
    const o = await ask(null, 'POST', '/api/account/reset', { code: mine, password: PW });
    expect(o.json().user).toMatchObject({ id: owner.id, owner: true });
    owner = { id: owner.id, cookie: cookieOf(o) };
  });

  it("keep the owner's part to the owner, and can block a rider without losing their data", async () => {
    for (const who of [null, guest]) {
      expect((await ask(who, 'GET', '/api/account/riders')).statusCode).toBe(who ? 403 : 401);
      expect((await ask(who, 'POST', '/api/account/invites', {})).statusCode).toBe(who ? 403 : 401);
    }
    const block = (id: string, blocked: boolean) => ask(owner, 'POST', `/api/account/riders/${id}/blocked`, { blocked });
    expect((await block(owner.id, true)).statusCode).toBe(404);
    await block(guest.id, true);
    expect((await ask(guest, 'GET', '/api/rides')).statusCode).toBe(401);
    expect((await ask(null, 'POST', '/api/account/sign-in', { username: 'bob', password: PW })).statusCode).toBe(401);
    await block(guest.id, false);
    guest = { id: guest.id, cookie: cookieOf(await ask(null, 'POST', '/api/account/sign-in', { username: 'bob', password: PW })) };
    expect((await ask(guest, 'GET', '/api/rides')).json().rides).toHaveLength(1);
  });

  it('keep only hashes, in a file only the server can read', async () => {
    const file = join(dir, 'accounts.json');
    const raw = await readFile(file, 'utf8');
    expect(raw).not.toContain(PW);
    expect(raw).not.toContain(guest.cookie.split('=')[1]);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await ask(null, 'GET', '/api/rides')).statusCode).toBe(200);
  });

  it('make someone guessing wait, without signing anyone out', async () => {
    for (let i = 0; i < 5; i++) await ask(null, 'POST', '/api/account/sign-in', { username: 'bob', password: 'not the password' });
    expect((await ask(null, 'POST', '/api/account/sign-in', { username: 'bob', password: PW })).statusCode).toBe(429);
    expect((await ask(guest, 'GET', '/api/rides')).statusCode).toBe(200);
  });
});

describe('logins that are required', () => {
  let d: string;
  let shut: typeof app;
  let code = '';
  const routes: { method: string; url: string }[] = [];
  beforeAll(async () => {
    d = await mkdtemp(join(tmpdir(), 'wattska-r-'));
    const open = await buildApp({ dataDir: d });
    expect((await open.inject({ method: 'POST', url: '/api/rides', headers: { 'content-type': 'application/octet-stream' }, payload: fit(150, 1) })).statusCode).toBe(201);
    // Every address there is, from the server itself, so that a new one can't be forgotten here.
    const tree = open.printRoutes({ commonPrefix: false });
    let path: string[] = [];
    for (const line of tree.split('\n')) {
      const m = /^([│ ]*)[├└]── (\S+)(?: \((.*)\))?/.exec(line);
      if (!m) continue;
      const depth = m[1]!.length / 4;
      path = [...path.slice(0, depth), m[2]!];
      for (const method of m[3]?.split(', ') ?? []) routes.push({ method, url: path.join('').replace(/:\w+/g, 'x1') });
    }
    await open.close();
    shut = await buildApp({ dataDir: d, logins: { required: true, setupCode: (c) => (code = c) } });
  });
  afterAll(async () => {
    await shut.close();
    await rm(d, { recursive: true, force: true });
  });
  const nothingOpen = async () => {
    for (const { method, url } of routes) {
      const r = await shut.inject({ method: method as 'GET', url });
      expect(`${method} ${url} ${r.statusCode}`).toBe(`${method} ${url} ${url === '/api/health' ? 200 : 401}`);
    }
  };

  it('let nobody in without signing in, before there are accounts and after', async () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(routes).toContainEqual({ method: 'GET', url: '/api/rides' });
    expect(routes).toContainEqual({ method: 'GET', url: '/api/derny/stream' });
    await nothingOpen();
    expect((await shut.inject('/api/account')).json()).toEqual({ setupNeeded: true, user: null, required: true });

    const r = await shut.inject({ method: 'POST', url: '/api/account/create', payload: { code, username: 'alice', password: PW } });
    expect(r.statusCode).toBe(201);
    await nothingOpen();
    // The owner has the data that was there, at their own address only.
    const cookie = cookieOf(r);
    const mine = await shut.inject({ url: `/api/r/${r.json().user.id}/rides`, headers: { cookie } });
    expect(mine.json().rides).toHaveLength(1);
    expect((await shut.inject({ url: '/api/rides', headers: { cookie } })).statusCode).toBe(401);
  });

  it("can't be got round by spelling an address another way", async () => {
    for (const url of ['/%61pi/rides', '/api/%72ides', '/api//rides', '//api/rides', '/api/rides/', '/API/rides', '/x/../api/rides', '/api/account/../rides', '/api/account/%2e%2e/rides', '/api/health/../rides', '/api/rides?x=/api/health', '/api/r/x/rides', '/api/r//rides', '/%61pi/r/x/rides'])
      for (const method of ['GET', 'HEAD', 'DELETE'] as const) {
        const r = await shut.inject({ method, url });
        expect(`${method} ${url} ${r.statusCode}`).toMatch(/ (401|404)$/);
        expect(r.body).not.toContain('summary');
      }
  });

  it('are set by a word the server must know', () => {
    const mode = (WATTSKA_LOGINS?: string) => loginsSetting({ WATTSKA_LOGINS });
    expect([mode(), mode(''), mode('0'), mode('1'), mode('required'), mode(' Required ')]).toEqual(['off', 'off', 'off', 'optional', 'required', 'required']);
    for (const slip of ['require', 'true', 'yes', '2']) expect(() => mode(slip)).toThrow('must be 0');
    expect(loginsSetting({ NEUTRON_LOGINS: '1' })).toBe('optional');
  });
});
