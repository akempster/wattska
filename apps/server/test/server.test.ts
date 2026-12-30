import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { homeWorld, courseRoute, DEFAULT_PROFILE, encodeFit, encodeSections, RideEngine, SOURCE_URL } from '@wattska/core';
import { buildApp } from '../src/app.ts';
import { sourceSetting } from '../src/setting.ts';
import { allRoutes } from '../../../packages/core/test/fixtures.ts';

let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wattska-'));
  app = await buildApp({ dataDir: dir });
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

function fakeRideFit(watts = 200, seconds = 150, startHour = 9, routeIndex = 1): Uint8Array {
  const eng = new RideEngine({ route: allRoutes()[routeIndex]!, profile: DEFAULT_PROFILE });
  let now = Date.UTC(2026, 11, 5) + startHour * 3600_000;
  eng.start(now);
  for (let i = 0; i < seconds * 10; i++) {
    now += 100;
    eng.pushTelemetry({ powerW: watts, heartRateBpm: 130, cadenceRpm: 88 }, now);
    eng.tick(now);
  }
  return encodeFit(eng.finish(now));
}

/** A few minutes' riding that ends `distanceM` along the road. */
function longRideFit(startedAt: number, distanceM: number): Uint8Array {
  const eng = new RideEngine({ route: allRoutes().find((r) => r.id === 'valley-beeches-2')!, profile: DEFAULT_PROFILE, test: 'sim' });
  let now = startedAt;
  eng.start(now);
  for (let i = 0; i < 2000; i++) {
    now += 100;
    if (i === 1500) eng.seek(distanceM);
    eng.pushTelemetry({ powerW: 200 }, now);
    eng.tick(now);
  }
  return encodeFit(eng.finish(now));
}

describe('setups', () => {
  it('returns a default until saved, then stores the cleaned list', async () => {
    let r = await app.inject({ method: 'GET', url: '/api/setups' });
    expect(r.json()).toMatchObject({ isDefault: true, setups: [{ id: 'default' }] });
    r = await app.inject({
      method: 'PUT',
      url: '/api/setups',
      payload: { setups: [{ id: 'erg', name: 'ERG', ride: { mode: 'erg', ergWatts: 180 } }, { name: 'Route' }] },
    });
    expect(r.statusCode).toBe(200);
    r = await app.inject({ method: 'GET', url: '/api/setups' });
    const body = r.json();
    expect(body.isDefault).toBe(false);
    expect(body.setups.map((s: { id: string }) => s.id)).toEqual(['erg', 'route']);
    expect(body.setups[0].ride).toMatchObject({ mode: 'erg', ergWatts: 180 });
    r = await app.inject({ method: 'PUT', url: '/api/setups', payload: { nope: 1 } });
    expect(r.statusCode).toBe(400);
  });
});

describe('versioning', () => {
  it("says where its source code is: Wattska's, or that of whoever changed it", async () => {
    const url = (WATTSKA_SOURCE_URL?: string) => sourceSetting({ WATTSKA_SOURCE_URL });
    expect([url(), url(''), url('https://git.example.org/me/wattska')]).toEqual([SOURCE_URL, SOURCE_URL, 'https://git.example.org/me/wattska']);
    for (const bad of ['javascript:alert(1)', 'git.example.org/me', 'ssh://git.example.org/me']) expect(() => url(bad)).toThrow('web address');
    const d = await mkdtemp(join(tmpdir(), 'wattska-s-'));
    const a = await buildApp({ dataDir: d, sourceUrl: url('https://git.example.org/me/wattska') });
    expect((await a.inject('/api/health')).json().source).toBe('https://git.example.org/me/wattska');
    await a.close();
    await rm(d, { recursive: true, force: true });
  });

  it('reports its build and stamps rides with both versions', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-v-'));
    const build = { version: '0.3.1-dev.2+abc1234', base: '0.3.0', commit: 'abc1234', dirty: false, builtAt: '2026-12-04T09:00:00.000Z' };
    const a = await buildApp({ dataDir: d, build });
    try {
      let r = await a.inject({ method: 'GET', url: '/api/health' });
      expect(r.json()).toMatchObject({ ok: true, version: build.version, build });
      expect(r.headers['x-wattska-version']).toBe(build.version);
      r = await a.inject({
        method: 'POST',
        url: '/api/rides',
        headers: { 'content-type': 'application/octet-stream', 'x-wattska-client': '0.3.0+def5678' },
        payload: Buffer.from(fakeRideFit(180, 30)),
      });
      expect(r.json().ride).toMatchObject({ clientVersion: '0.3.0+def5678', serverVersion: build.version });
      // An app loaded before the new name says it the old way.
      r = await a.inject({
        method: 'POST',
        url: '/api/rides',
        headers: { 'content-type': 'application/octet-stream', 'x-neutron-client': '0.3.0' },
        payload: Buffer.from(fakeRideFit(185, 30, 5)),
      });
      expect(r.json().ride.clientVersion).toBe('0.3.0');
      // A malformed client header is ignored rather than stored.
      r = await a.inject({
        method: 'POST',
        url: '/api/rides',
        headers: { 'content-type': 'application/octet-stream', 'x-wattska-client': '<script>' },
        payload: Buffer.from(fakeRideFit(190, 30, 11)),
      });
      expect(r.json().ride.clientVersion).toBeUndefined();
    } finally {
      await a.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});

describe('server API', () => {
  it('serves a default profile and stores updates', async () => {
    let r = await app.inject({ method: 'GET', url: '/api/profile' });
    expect(r.json().isDefault).toBe(true);
    r = await app.inject({ method: 'PUT', url: '/api/profile', payload: { riderMassKg: 90, heightCm: 180 } });
    expect(r.json().profile.riderMassKg).toBe(90);
    r = await app.inject({ method: 'GET', url: '/api/profile' });
    expect(r.json()).toMatchObject({ isDefault: false, profile: { riderMassKg: 90 } });
  });

  it('accepts a FIT upload, lists it, de-duplicates and serves it back', async () => {
    const fit = fakeRideFit();
    const headers = { 'content-type': 'application/octet-stream' };
    let r = await app.inject({ method: 'POST', url: '/api/rides', headers, payload: Buffer.from(fit) });
    expect(r.statusCode).toBe(201);
    const id = r.json().ride.id;
    r = await app.inject({ method: 'POST', url: '/api/rides', headers, payload: Buffer.from(fit) });
    expect(r.json().duplicate).toBe(true);
    r = await app.inject({ method: 'GET', url: '/api/rides' });
    expect(r.json().rides).toHaveLength(1);
    expect(r.json().rides[0].summary.avgPowerW).toBe(200);
    r = await app.inject({ method: 'GET', url: `/api/rides/${id}/fit` });
    expect(r.rawPayload.length).toBe(fit.length);
    r = await app.inject({ method: 'DELETE', url: `/api/rides/${id}` });
    expect(r.json().ok).toBe(true);
  });

  it('keeps what is unlocked, and works out the balance from saved rides', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-x-'));
    const app = await buildApp({ dataDir: d });
    const view = async () => (await app.inject({ method: 'GET', url: '/api/exploration' })).json();
    const unlock = (road: string) => app.inject({ method: 'POST', url: '/api/exploration/unlock', payload: { road } });
    const upload = async (startedAt: number) => {
      const headers = { 'content-type': 'application/octet-stream' };
      const beeches = homeWorld().courses.find((c) => c.id === 'valley-beeches-2')!;
      const lengthM = courseRoute(homeWorld(), beeches).lengthM;
      const q = new URLSearchParams({ route: 'valley-beeches-2', sections: encodeSections([{ courseId: 'valley-beeches-2', fromM: 0, toM: lengthM, courseFromM: 0 }]) });
      return (await app.inject({ method: 'POST', url: `/api/rides?${q}`, headers, payload: Buffer.from(longRideFit(startedAt, lengthM)) })).json();
    };
    expect(await view()).toMatchObject({ openAll: false, unlocked: [], earned: 0, balance: 0, ridden: { riddenM: 0 } });
    expect((await unlock('mill-lane')).statusCode).toBe(409);
    expect((await unlock('beech-hill')).statusCode).toBe(400); // open from the start

    // A ride from before exploring began earns nothing, and clears nothing.
    expect((await upload(Date.now() - 86_400_000)).earned).toBeUndefined();
    expect(await view()).toMatchObject({ earned: 0, ridden: { riddenM: 0 } });

    const r = await upload(Date.now() + 1000);
    expect(r.earned.firsts).toMatchObject([{ course: 'valley-beeches-2' }]);
    let v = await view();
    expect(v.balance).toBe(r.earned.total);
    expect(Object.keys(v.ridden.roads)).toContain('beech-hill');
    expect(v.done).toEqual(['valley-beeches-2']);

    v = (await unlock('mill-lane')).json();
    expect(v.unlocked).toEqual(['mill-lane']);
    expect(v.balance).toBe(v.earned - v.spent);
    expect((await unlock('mill-lane')).json().spent).toBe(v.spent); // sent twice, paid once
    expect((await unlock('hairpins')).statusCode).toBe(409);

    v = (await app.inject({ method: 'PUT', url: '/api/exploration', payload: { openAll: true } })).json();
    expect(v).toMatchObject({ openAll: true, unlocked: ['mill-lane'] });
    expect((await app.inject({ method: 'PUT', url: '/api/exploration', payload: {} })).statusCode).toBe(400);
    await app.close();
    await rm(d, { recursive: true, force: true });
  });

  it('rejects junk FIT uploads', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/rides',
      headers: { 'content-type': 'application/octet-stream' },
      payload: Buffer.from('this is not a fit file at all'),
    });
    expect(r.statusCode).toBe(422);
  });

  it('imports GPX routes', async () => {
    let pts = '';
    for (let i = 0; i <= 100; i++) pts += `<trkpt lat="${51 + i * 0.0002}" lon="0"><ele>${i}</ele></trkpt>`;
    let r = await app.inject({
      method: 'POST',
      url: '/api/routes?name=Hill',
      headers: { 'content-type': 'application/gpx+xml' },
      payload: `<gpx><trk><trkseg>${pts}</trkseg></trk></gpx>`,
    });
    expect(r.statusCode).toBe(201);
    const id = r.json().route.id;
    r = await app.inject({ method: 'GET', url: '/api/routes' });
    expect(r.json().routes.some((x: { id: string }) => x.id === id)).toBe(true);
    r = await app.inject({ method: 'GET', url: `/api/routes/${id}` });
    expect(r.json().geo).toBe(true);
  });

  it('stores traces', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/traces',
      payload: { v: 1, startedAt: 0, entries: [{ t: 0, dev: 'x', dir: 'evt', msg: 'hi' }] },
    });
    expect(r.statusCode).toBe(201);
  });
});

describe('power curve, bests and detail', () => {
  const headers = { 'content-type': 'application/octet-stream' };
  it('reports new personal bests and serves ride detail', async () => {
    let r = await app.inject({ method: 'POST', url: '/api/rides?name=Easy', headers, payload: Buffer.from(fakeRideFit(150, 150, 10)) });
    expect(r.statusCode).toBe(201);
    const first = r.json();
    expect(first.ride.curve['60']).toBe(150);
    expect(first.pbs.some((p: { kind: string; durationS?: number }) => p.kind === 'power' && p.durationS === 60)).toBe(true);
    r = await app.inject({ method: 'POST', url: '/api/rides', headers, payload: Buffer.from(fakeRideFit(250, 130, 11)) });
    const second = r.json();
    const p30 = second.pbs.find((p: { durationS?: number }) => p.durationS === 30);
    expect(p30).toMatchObject({ value: 250, previous: 150 });
    expect(second.pbs.find((p: { durationS?: number }) => p.durationS === 60)).toMatchObject({ value: 250, previous: 150 });
    r = await app.inject({ method: 'GET', url: '/api/stats/curve' });
    expect(r.json().curve['30'].watts).toBe(250);
    r = await app.inject({ method: 'GET', url: `/api/rides/${second.ride.id}/detail` });
    const d = r.json();
    expect(d.detail.power.length).toBeGreaterThanOrEqual(30);
    expect(d.detail.laps.length).toBe(1);
    expect(d.allTime['60'].watts).toBe(150);
    r = await app.inject({ method: 'GET', url: '/api/stats/bests' });
    expect(r.json().distance.value).toBeGreaterThan(0);
    // Career: the upload reports what the ride earned, and /api/career sums up every ride.
    expect(first.career.newAchievements.map((a: { id: string }) => a.id)).toContain('rides-1');
    expect(first.career.xpGained).toBeGreaterThan(0);
    expect(second.ride.facts.maxSpeedMs).toBeGreaterThan(0);
    r = await app.inject({ method: 'GET', url: '/api/career' });
    const c = r.json();
    expect(c.totals.rides).toBe(2);
    expect(c.level.n).toBeGreaterThanOrEqual(1);
    expect(c.records.allTime.some((x: { id: string }) => x.id === 'max-speed')).toBe(true);
  });
});

describe('workouts API', () => {
  it('lists built-ins and imports .zwo', async () => {
    let r = await app.inject({ method: 'GET', url: '/api/workouts' });
    expect(r.json().workouts.some((w: { id: string }) => w.id === 'ramp-test')).toBe(true);
    r = await app.inject({
      method: 'POST',
      url: '/api/workouts',
      headers: { 'content-type': 'text/xml' },
      payload: '<workout_file><name>Mine</name><workout><SteadyState Duration="600" Power="0.7"/></workout></workout_file>',
    });
    expect(r.statusCode).toBe(201);
    const id = r.json().workout.id;
    r = await app.inject({ method: 'GET', url: `/api/workouts/${id}` });
    expect(r.json().steps).toHaveLength(1);
    r = await app.inject({ method: 'DELETE', url: `/api/workouts/${id}` });
    expect(r.json().ok).toBe(true);
  });
});

describe('free ride place', () => {
  const put = (payload: unknown) => app.inject({ method: 'PUT', url: '/api/world-state', payload: payload as object });
  const get = async () => (await app.inject({ method: 'GET', url: '/api/world-state' })).json().place;
  const place = (alongM: number, at: number) => ({ v: 2, world: 'neutron-valley', leg: { road: 'willow-lane', reverse: false }, alongM, at, rideId: 'r1' });

  it('keeps the newest place and turns down anything else', async () => {
    expect(await get()).toBeNull();
    expect((await put({ world: 'x' })).statusCode).toBe(400);
    expect((await put(place(2000, 5000))).json().place).toEqual(place(2000, 5000));
    // An older ride sent late doesn't move it back.
    expect((await put(place(100, 4000))).json().place.alongM).toBe(2000);
    expect((await get()).alongM).toBe(2000);
    // A clock running ahead is brought back to now.
    await put(place(3000, Date.now() + 1e9));
    expect((await get()).at).toBeLessThanOrEqual(Date.now());
    expect((await get()).alongM).toBe(3000);
  });

  it('has no ghosts', async () => {
    expect((await app.inject('/api/ghosts?route=free-neutron-valley')).json()).toEqual({ ghosts: [] });
  });
});

describe('ghosts', () => {
  const headers = { 'content-type': 'application/octet-stream' };
  it('serves the best and the last ride on a route', async () => {
    const route = 'valley-beeches-2'; // 11 km: a best ride must cover most of it
    let r = await app.inject({ method: 'GET', url: `/api/ghosts?route=${route}` });
    expect(r.json().ghosts).toEqual([]);
    // A fast full lap, then a short slower spin later the same day (too short to count as the best).
    r = await app.inject({ method: 'POST', url: `/api/rides?route=${route}`, headers, payload: Buffer.from(fakeRideFit(300, 1300, 14, 0)) });
    expect(r.json().ride.routeId).toBe(route);
    await app.inject({ method: 'POST', url: `/api/rides?route=${route}`, headers, payload: Buffer.from(fakeRideFit(150, 120, 15, 0)) });
    r = await app.inject({ method: 'GET', url: `/api/ghosts?route=${route}` });
    const ghosts = r.json().ghosts as { kind: string; label: string; t: number[]; d: number[]; avgPowerW: number }[];
    expect(ghosts.map((g) => g.kind)).toEqual(['pr', 'self']);
    expect(ghosts[0]!.avgPowerW).toBeGreaterThan(ghosts[1]!.avgPowerW);
    expect(ghosts[0]!.d.at(-1)).toBeGreaterThan(ghosts[1]!.d.at(-1)!);
    expect(ghosts[0]!.t.length).toBeGreaterThan(10);
    r = await app.inject({ method: 'GET', url: '/api/ghosts?route=../x' });
    expect(r.statusCode).toBe(400);
  });

  it('builds world course ghosts from the stretches that followed the course', async () => {
    // A ride that followed one course for its first 2 km, then another from its start line.
    const fit = Buffer.from(fakeRideFit(300, 600, 16, 0));
    const sections = 'valley-pass-2:0:2000:0:250;valley-beeches-2:0:4000:0:500;valley-orchard-2:2500:4000:900:180;bad:x';
    let r = await app.inject({ method: 'POST', url: `/api/rides?route=valley-pass-2&sections=${encodeURIComponent(sections)}&difficulty=${encodeURIComponent('0:50;812:100;900:-')}&tz=60`, headers, payload: fit });
    expect(r.statusCode).toBe(201);
    // The malformed one is dropped.
    expect(r.json().ride.sections.map((x: { courseId: string }) => x.courseId)).toEqual(['valley-pass-2', 'valley-beeches-2', 'valley-orchard-2']);
    expect(r.json().ride.tzMin).toBe(60);
    expect(r.json().ride.difficulty).toEqual([{ fromM: 0, pct: 50 }, { fromM: 812, pct: 100 }, { fromM: 900, pct: null }]);
    r = await app.inject({ method: 'GET', url: '/api/ghosts?route=valley-pass-2' });
    const pass = r.json().ghosts as { kind: string; d: number[] }[];
    // Too short for a best: just the last ride, cut to its 2 km.
    expect(pass.map((g) => g.kind)).toEqual(['self']);
    expect(pass[0]!.d.at(-1)).toBeLessThanOrEqual(2000);
    expect(pass[0]!.d.at(-1)).toBeGreaterThan(1800);
    // A section that started part way round a course can't be a ghost.
    r = await app.inject({ method: 'GET', url: '/api/ghosts?route=valley-orchard-2' });
    expect(r.json().ghosts).toEqual([]);
  });
});

describe('joining rides', () => {
  it('joins a ride to the one just before it, counts it once, and splits it again', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-join-'));
    const a2 = await buildApp({ dataDir: d });
    await writeFile(join(d, 'exploration.json'), JSON.stringify({ v: 1, since: 0, unlocked: [], openAll: false }));
    const h = { 'content-type': 'application/octet-stream' };
    const post = async (startHour: number, seconds: number) => (await a2.inject({ method: 'POST', url: '/api/rides?route=valley-beeches-2&name=Beeches', headers: h, payload: Buffer.from(fakeRideFit(200, seconds, startHour)) })).json();
    const rides = async () => (await a2.inject({ method: 'GET', url: '/api/rides' })).json().rides as { id: string; joined?: unknown[] }[];
    const career = async () => (await a2.inject({ method: 'GET', url: '/api/career' })).json();

    const far = await post(5, 150);
    expect(far.joins).toBeNull();
    const first = await post(9, 150);
    expect(first.joins).toBeNull(); // hours after the last
    const second = await post(9 + 180 / 3600, 300); // 30 s after the first ended
    expect(second.joins).toMatchObject({ id: first.ride.id, name: 'Beeches', timerS: 151, gapS: 30 });
    const was = await career();

    let r = await a2.inject({ method: 'POST', url: `/api/rides/${second.ride.id}/join` });
    expect(r.statusCode).toBe(201);
    const ride = r.json().ride;
    expect(ride.summary.totalTimerS).toBe(452);
    expect(ride.sections).toHaveLength(2);
    expect((await rides()).map((x) => x.id)).toEqual([ride.id, far.ride.id]);
    const now = await career();
    expect(now.totals.rides).toBe(was.totals.rides - 1);
    expect(now.totals.movingS).toBe(was.totals.movingS);
    expect(now.totals.distanceM).toBeCloseTo(was.totals.distanceM, 0);
    // Its FIT file is the joined one, and sending an original again doesn't bring it back.
    expect((await a2.inject({ method: 'GET', url: `/api/rides/${ride.id}/fit` })).rawPayload.length).toBeGreaterThan(1000);
    expect((await post(9, 150)).duplicate).toBe(true);
    expect(await rides()).toHaveLength(2);
    // Nothing is near enough now.
    expect((await a2.inject({ method: 'POST', url: `/api/rides/${ride.id}/join` })).statusCode).toBe(409);

    r = await a2.inject({ method: 'POST', url: `/api/rides/${ride.id}/split` });
    expect(r.statusCode).toBe(200);
    expect((await rides()).map((x) => x.id)).toEqual([second.ride.id, first.ride.id, far.ride.id]);
    expect(await career()).toEqual(was);
    await a2.close();
    await rm(d, { recursive: true, force: true });
  });

  it("won't join across the moment exploring began, which would lose the second ride's Gels", async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-join-'));
    const a2 = await buildApp({ dataDir: d });
    await writeFile(join(d, 'exploration.json'), JSON.stringify({ v: 1, since: Date.UTC(2026, 11, 5, 9, 1), unlocked: [], openAll: false }));
    const h = { 'content-type': 'application/octet-stream' };
    await a2.inject({ method: 'POST', url: '/api/rides', headers: h, payload: Buffer.from(fakeRideFit(200, 150, 9)) });
    const r = await a2.inject({ method: 'POST', url: '/api/rides', headers: h, payload: Buffer.from(fakeRideFit(200, 150, 9 + 180 / 3600)) });
    expect(r.json().joins).toBeNull();
    await a2.close();
    await rm(d, { recursive: true, force: true });
  });
});

describe('client files', () => {
  it('serves the app page for app paths, and a 404 for missing files (an old build\'s scripts)', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const d = await mkdtemp(join(tmpdir(), 'wattska-dist-'));
    await mkdir(join(d, 'assets'));
    await writeFile(join(d, 'index.html'), '<!doctype html><title>app</title>');
    await writeFile(join(d, 'assets', 'scene-new.js'), 'export {}');
    const web = await buildApp({ dataDir: dir, clientDist: d });
    try {
      let r = await web.inject({ method: 'GET', url: '/assets/scene-new.js' });
      expect(r.statusCode).toBe(200);
      r = await web.inject({ method: 'GET', url: '/assets/scene-old.js' });
      expect(r.statusCode).toBe(404);
      r = await web.inject({ method: 'GET', url: '/watch' });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toContain('text/html');
    } finally {
      await web.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});

describe('max heart rate from rides', () => {
  it('reports the highest heart rate held in the stored rides', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-hr-'));
    const a = await buildApp({ dataDir: d });
    try {
      let r = await a.inject({ method: 'GET', url: '/api/stats/max-hr' });
      expect(r.json()).toEqual({ best: null });
      r = await a.inject({ method: 'POST', url: '/api/rides', headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from(fakeRideFit()) });
      expect(r.statusCode).toBe(201);
      r = await a.inject({ method: 'GET', url: '/api/stats/max-hr' });
      expect(r.json().best).toMatchObject({ bpm: 130 });
    } finally {
      await a.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});

describe('test rides', () => {
  it('keeps simulator rides and their markers apart from real rides', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-test-'));
    const a = await buildApp({ dataDir: d });
    try {
      const eng = new RideEngine({ route: allRoutes()[1]!, profile: DEFAULT_PROFILE, test: 'sim' });
      let now = Date.UTC(2026, 11, 14, 9);
      eng.start(now);
      for (let i = 0; i < 300; i++) {
        now += 100;
        eng.pushTelemetry({ powerW: 200, cadenceRpm: 88 }, now);
        eng.tick(now);
      }
      eng.mark(now, '3D');
      const rec = eng.finish(now);
      rec.markers![0]!.note = 'hedge floats';

      let r = await a.inject({ method: 'POST', url: '/api/test-rides', payload: { ...rec, app: '0.1.1-test' } });
      expect(r.statusCode).toBe(201);
      expect(r.json().ride).toMatchObject({ id: rec.id, test: 'sim', app: '0.1.1-test', markers: [{ n: 1, note: 'hedge floats' }] });

      r = await a.inject({ method: 'GET', url: '/api/test-rides' });
      expect(r.json().rides).toHaveLength(1);
      r = await a.inject({ method: 'GET', url: `/api/test-rides/${rec.id}` });
      expect(r.json().markers[0].view).toBe('3D');

      // Saving again (a note edited) replaces it rather than adding another.
      rec.markers![0]!.note = 'hedge floats above the bank';
      await a.inject({ method: 'POST', url: '/api/test-rides', payload: rec });
      r = await a.inject({ method: 'GET', url: '/api/test-rides' });
      expect(r.json().rides).toHaveLength(1);
      expect(r.json().rides[0].markers[0].note).toBe('hedge floats above the bank');

      // Not a real ride: nothing in the ride list, stats or career.
      r = await a.inject({ method: 'GET', url: '/api/rides' });
      expect(r.json().rides).toEqual([]);
      r = await a.inject({ method: 'GET', url: '/api/stats/max-hr' });
      expect(r.json()).toEqual({ best: null });

      // A normal ride is refused here.
      r = await a.inject({ method: 'POST', url: '/api/test-rides', payload: { ...rec, test: undefined } });
      expect(r.statusCode).toBe(400);

      r = await a.inject({ method: 'DELETE', url: `/api/test-rides/${rec.id}` });
      expect(r.statusCode).toBe(200);
      r = await a.inject({ method: 'GET', url: '/api/test-rides' });
      expect(r.json().rides).toEqual([]);
    } finally {
      await a.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});

describe('records you can trust', () => {
  const headers = { 'content-type': 'application/octet-stream' };
  /** A ride from per-second power and cadence. */
  const rideFit = (secs: { w: number; rpm: number }[], startHour: number) => {
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
    let now = Date.UTC(2026, 11, 6, startHour);
    eng.start(now);
    for (const s of secs)
      for (let i = 0; i < 10; i++) {
        now += 100;
        eng.pushTelemetry({ powerW: s.w, cadenceRpm: s.rpm, heartRateBpm: 120 }, now);
        eng.tick(now);
      }
    return Buffer.from(encodeFit(eng.finish(now)));
  };
  const steady = (n: number, w = 180) => Array.from({ length: n }, () => ({ w, rpm: 90 }));

  it('counts a short sprint out of coasting, and works out older stored curves again', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-records-'));
    let a = await buildApp({ dataDir: d });
    try {
      // Coasting downhill, a short sprint at high cadence, then coasting again.
      const coast = Array.from({ length: 10 }, () => ({ w: 0, rpm: 0 }));
      const sprint = [300, 600, 700, 700, 650, 600, 500].map((w, i) => ({ w, rpm: 130 + i * 5 }));
      const r = await a.inject({ method: 'POST', url: '/api/rides', headers, payload: rideFit([...steady(100), ...coast, ...sprint, ...coast, ...steady(100)], 9) });
      expect(r.statusCode).toBe(201);
      const curve = r.json().ride.curve;
      expect(curve['1']).toBeGreaterThan(650);
      expect(curve['5']).toBeGreaterThan(550);
      await a.close();

      // As stored by version 2, with the sprint left out.
      const index = join(d, 'rides.json');
      const rides = JSON.parse(await readFile(index, 'utf8'));
      rides[0].curve = { ...curve, '1': 180, '5': 180 };
      rides[0].curveV = 2;
      await writeFile(index, JSON.stringify(rides));
      a = await buildApp({ dataDir: d });
      const bests = (await a.inject({ method: 'GET', url: '/api/stats/bests' })).json();
      expect(bests.curve['1'].watts).toBe(curve['1']);
      expect(bests.curve['5'].watts).toBe(curve['5']);
    } finally {
      await a.close();
      await rm(d, { recursive: true, force: true });
    }
  });

  it('works out stored curves again so a rest counts, and leaves the career facts alone', async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-records-'));
    let a = await buildApp({ dataDir: d });
    try {
      // Two 5-minute efforts with a 10-minute pause between.
      const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
      let now = Date.UTC(2026, 11, 6, 9);
      eng.start(now);
      for (let s = 0; s < 1200; s++) {
        if (s === 300) eng.pause(now);
        if (s === 900) eng.resume(now);
        for (let i = 0; i < 10; i++) {
          now += 100;
          eng.pushTelemetry({ powerW: s < 300 || s >= 900 ? 250 : 0, cadenceRpm: 90, heartRateBpm: 120 }, now);
          eng.tick(now);
        }
      }
      const r = await a.inject({ method: 'POST', url: '/api/rides', headers, payload: Buffer.from(encodeFit(eng.finish(now))) });
      expect(r.json().ride.curve).toMatchObject({ '300': 250, '600': 125 });
      await a.close();

      // As stored by version 3, with facts from a time when the FTP was 200 W.
      const index = join(d, 'rides.json');
      const rides = JSON.parse(await readFile(index, 'utf8'));
      const facts = { ...rides[0].facts, ftpW: 200, hard: { tempo: 1, threshold: 2, vo2: 3 } };
      Object.assign(rides[0], { curveV: 3, facts });
      rides[0].curve['600'] = 250;
      await writeFile(index, JSON.stringify(rides));
      a = await buildApp({ dataDir: d });
      expect((await a.inject({ method: 'GET', url: '/api/stats/bests' })).json().curve['600'].watts).toBe(125);
      expect(JSON.parse(await readFile(index, 'utf8'))[0]).toMatchObject({ curveV: 4, facts });
      await a.close();

      // Facts from before a rest ended an effort: worked out again, still against that FTP.
      rides[0].facts = { ...facts, v: 3 };
      await writeFile(index, JSON.stringify(rides));
      a = await buildApp({ dataDir: d });
      const again = JSON.parse(await readFile(index, 'utf8'))[0].facts;
      expect(again).toMatchObject({ v: 4, ftpW: 200, efforts: facts.efforts });
      // Of the 600 s, all but the half minute it takes to build up again after the rest.
      expect(again.hard.vo2).toBeGreaterThan(565);
      expect(again.hard.vo2).toBeLessThan(590);
    } finally {
      await a.close();
      await rm(d, { recursive: true, force: true });
    }
  });

  it("doesn't count a false start", async () => {
    const d = await mkdtemp(join(tmpdir(), 'wattska-records-'));
    const a = await buildApp({ dataDir: d });
    try {
      let r = await a.inject({ method: 'POST', url: '/api/rides', headers, payload: rideFit(steady(200), 9) });
      expect(r.statusCode).toBe(201);

      // A 60 s false start: listed, but not in the career, bests or ride count.
      r = await a.inject({ method: 'POST', url: '/api/rides', headers, payload: rideFit(steady(60, 400), 12) });
      expect(r.statusCode).toBe(201);
      expect(r.json().pbs).toEqual([]);
      r = await a.inject({ method: 'GET', url: '/api/rides' });
      expect(r.json().rides).toHaveLength(2);
      r = await a.inject({ method: 'GET', url: '/api/career' });
      expect(r.json().totals.rides).toBe(1);
      r = await a.inject({ method: 'GET', url: '/api/stats/bests' });
      expect(r.json().curve['5'].watts).toBeLessThan(250);
    } finally {
      await a.close();
      await rm(d, { recursive: true, force: true });
    }
  });
});
