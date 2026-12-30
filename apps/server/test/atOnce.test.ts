import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, encodeFit, RideEngine, type RideRecord } from '@wattska/core';
import { buildApp } from '../src/app.ts';
import { allRoutes } from '../../../packages/core/test/fixtures.ts';

/** A 150 s ride on 5 January, starting at `hour`. */
function ride(hour: number, test?: 'sim'): RideRecord {
  const eng = new RideEngine({ route: allRoutes()[1]!, profile: DEFAULT_PROFILE, ...(test ? { test } : {}) });
  let now = Date.UTC(2026, 0, 5, hour);
  eng.start(now);
  for (let i = 0; i < 1500; i++) {
    now += 100;
    if (i % 5 === 0) eng.pushTelemetry({ powerW: 150 + hour, cadenceRpm: 90 }, now);
    eng.tick(now);
  }
  return eng.finish(now);
}

const HOURS = [8, 10, 12, 14, 16];
const FIT = { 'content-type': 'application/octet-stream' };
const XML = { 'content-type': 'text/xml' };
const fit = (hour: number) => Buffer.from(encodeFit(ride(hour)));

describe('changes sent at the same moment', () => {
  let dir: string;
  let app: FastifyInstance;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wattska-once-'));
    app = await buildApp({ dataDir: dir });
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const upload = (payload: Buffer) => app.inject({ method: 'POST', url: '/api/rides', headers: FIT, payload });
  const list = async (url: string, key: string) => (await app.inject(url)).json()[key] as { id: string; builtin?: boolean }[];

  it('keeps every ride, newest first, and then every delete', async () => {
    const sent = await Promise.all(HOURS.map((h) => upload(fit(h))));
    expect(sent.map((r) => r.statusCode)).toEqual(HOURS.map(() => 201));
    const ids = sent.map((r) => r.json().ride.id as string);
    expect((await list('/api/rides', 'rides')).map((r) => r.id)).toEqual([...ids].reverse());

    const extra = upload(fit(18));
    const gone = await Promise.all(ids.slice(0, 3).map((id) => app.inject({ method: 'DELETE', url: `/api/rides/${id}` })));
    expect(gone.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    const last = (await extra).json().ride.id;
    expect((await list('/api/rides', 'rides')).map((r) => r.id)).toEqual([last, ids[4], ids[3]]);
  });

  it('stores one ride sent twice only once', async () => {
    const same = fit(9);
    const r = await Promise.all([upload(same), upload(same)]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 201]);
    expect(await list('/api/rides', 'rides')).toHaveLength(1);
  });

  it('keeps every workout, route and test ride', async () => {
    const before = { w: (await list('/api/workouts', 'workouts')).length, r: (await list('/api/routes', 'routes')).length };
    const gpx = (n: number) =>
      `<gpx><trk><name>R${n}</name><trkseg>${Array.from({ length: 40 }, (_, i) => `<trkpt lat="${50 + n / 10 + i / 2000}" lon="1"><ele>${10 + i}</ele></trkpt>`).join('')}</trkseg></trk></gpx>`;
    const codes = await Promise.all(
      HOURS.flatMap((n) => [
        app.inject({ method: 'POST', url: '/api/workouts', headers: XML, payload: `<workout_file><name>W${n}</name><workout><SteadyState Duration="${n * 60}" Power="0.7"/></workout></workout_file>` }),
        app.inject({ method: 'POST', url: '/api/routes', headers: XML, payload: gpx(n) }),
        app.inject({ method: 'POST', url: '/api/test-rides', payload: ride(n, 'sim') as object }),
      ]),
    );
    expect(codes.map((r) => r.statusCode)).toEqual(codes.map(() => 201));
    expect((await list('/api/workouts', 'workouts')).length - before.w).toBe(5);
    expect((await list('/api/routes', 'routes')).length - before.r).toBe(5);
    expect(await list('/api/test-rides', 'rides')).toHaveLength(5);
  });

  it("isn't held up by a phone that drops off mid-upload, or by an upload that fails", async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    for (const h of [8, 10]) {
      const body = fit(h);
      await new Promise<void>((done) => {
        const s = connect(port, '127.0.0.1', () => {
          s.write(`POST /api/rides HTTP/1.1\r\nhost: x\r\ncontent-type: application/octet-stream\r\ncontent-length: ${body.length}\r\n\r\n`);
          s.write(body, () => s.destroy());
        });
        s.on('close', () => done());
      });
    }
    expect((await upload(Buffer.alloc(100))).statusCode).toBe(422);
    expect((await upload(fit(12))).statusCode).toBe(201);
    expect((await app.inject({ method: 'DELETE', url: '/api/rides/none' })).statusCode).toBe(404);
  });
});
