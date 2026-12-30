import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, RideEngine, type LiveFrame } from '@wattska/core';
import { buildApp } from '../src/app.ts';
import { allRoutes } from '../../../packages/core/test/fixtures.ts';

let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let base: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wattska-live-'));
  app = await buildApp({ dataDir: dir });
  base = await app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

function frame(distanceM = 100): LiveFrame {
  const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE, id: 'ride-1' });
  eng.start(1000);
  return {
    v: 1,
    snap: { ...eng.snapshot(1000), distanceM },
    ftpW: 250,
    hud: ['power'],
    standUp: null,
    standUpScore: { completed: 0, prompted: 0, streak: 0 },
  };
}

/** Read server-sent events until `want` of them have arrived. */
async function readEvents(res: Response, want: number): Promise<{ event: string; data: unknown }[]> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const out: { event: string; data: unknown }[] = [];
  while (out.length < want) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) out.push({ event, data: JSON.parse(data) });
    }
  }
  await reader.cancel();
  return out;
}

describe('live relay', () => {
  it('rejects anything that is not a frame', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/live', payload: { v: 1, snap: {} } });
    expect(r.statusCode).toBe(400);
  });

  it('keeps the latest frame and streams new ones to watchers', async () => {
    let r = await app.inject({ method: 'POST', url: '/api/live', payload: frame(100) });
    expect(r.statusCode).toBe(204);
    r = await app.inject({ method: 'GET', url: '/api/live' });
    expect(r.json()).toMatchObject({ frame: { snap: { rideId: 'ride-1', distanceM: 100 } } });

    const res = await fetch(`${base}/api/live/stream`);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = readEvents(res, 3);
    // Give the stream a moment to register before publishing.
    await new Promise((ok) => setTimeout(ok, 50));
    await fetch(`${base}/api/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(frame(150)) });
    await fetch(`${base}/api/live?ride=other`, { method: 'DELETE' });
    await fetch(`${base}/api/live?ride=ride-1`, { method: 'DELETE' });
    const got = await events;
    expect(got.map((e) => e.event)).toEqual(['frame', 'frame', 'end']);
    expect((got[0]!.data as LiveFrame).snap.distanceM).toBe(100);
    expect((got[1]!.data as LiveFrame).snap.distanceM).toBe(150);
    expect(got[2]!.data).toEqual({ rideId: 'ride-1' });

    r = await app.inject({ method: 'GET', url: '/api/live' });
    expect(r.json()).toMatchObject({ frame: null });
  });
});
