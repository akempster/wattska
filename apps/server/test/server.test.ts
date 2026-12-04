import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, encodeFit, RideEngine, syntheticRoutes } from '@neutron/core';
import { buildApp } from '../src/app.ts';

let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'neutron-'));
  app = await buildApp({ dataDir: dir });
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

function fakeRideFit(): Uint8Array {
  const eng = new RideEngine({ route: syntheticRoutes()[1]!, profile: DEFAULT_PROFILE });
  let now = Date.UTC(2026, 11, 5, 9);
  eng.start(now);
  for (let i = 0; i < 600; i++) {
    now += 100;
    eng.pushTelemetry({ powerW: 200, heartRateBpm: 130, cadenceRpm: 88 }, now);
    eng.tick(now);
  }
  return encodeFit(eng.finish(now));
}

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
