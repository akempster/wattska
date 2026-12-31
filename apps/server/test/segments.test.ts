import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DEFAULT_PROFILE, encodeFit, encodeSections, RideEngine, type SegmentBoard, syntheticRoutes } from '@wattska/core';
import { buildApp } from '../src/app.ts';

it('keeps your best times on the timed climbs, for rides saved before there were any too', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wattska-s-'));
  let app = await buildApp({ dataDir: dir });
  const route = syntheticRoutes().find((r) => r.id === 'valley-beeches-2')!;
  const ride = async (watts: number, t: number) => {
    const eng = new RideEngine({ route, profile: DEFAULT_PROFILE });
    eng.start(t);
    while (eng.distanceM < 3300) {
      t += 250;
      eng.pushTelemetry({ powerW: watts }, t);
      eng.tick(t);
    }
    const rec = eng.finish(t);
    const q = new URLSearchParams({ route: route.id, sections: encodeSections(rec.sections!) });
    return (await app.inject({ method: 'POST', url: `/api/rides?${q}`, headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from(encodeFit(rec)) })).json();
  };
  const boards = async (): Promise<SegmentBoard[]> => (await app.inject('/api/segments')).json().segments;
  const old = (b: SegmentBoard[]) => b.find((x) => x.id === 'climb-old-drove')!;

  expect(old(await boards())).toMatchObject({ count: 0, top: [], best: null });
  const a = await ride(200, Date.UTC(2026, 11, 28, 9));
  expect(a.segments).toMatchObject([{ id: 'climb-old-drove', rank: 1, bestS: null }]);
  const b = await ride(250, Date.UTC(2026, 11, 29, 9));
  expect(b.segments).toMatchObject([{ rank: 1, bestS: a.segments[0].s }]);
  const c = await ride(220, Date.UTC(2026, 11, 30, 9));
  expect(c.segments).toMatchObject([{ rank: 2, bestS: b.segments[0].s }]);
  const now = await boards();
  expect(old(now)).toMatchObject({ count: 3, top: [{ rideId: b.ride.id, avgPowerW: 250 }, { rideId: c.ride.id }, { rideId: a.ride.id }] });
  expect(old(now).best!.at(-1)).toBe(b.segments[0].s);
  await app.close();

  // As an earlier version left them: timed from the files.
  const file = join(dir, 'rides.json');
  const rides = JSON.parse(await readFile(file, 'utf8'));
  for (const r of rides) {
    delete r.segments;
    delete r.segmentsV;
  }
  await writeFile(file, JSON.stringify(rides));
  app = await buildApp({ dataDir: dir });
  expect(await boards()).toEqual(now);

  // A deleted ride's time goes with it.
  await app.inject({ method: 'DELETE', url: `/api/rides/${b.ride.id}` });
  expect(old(await boards()).top[0]!.rideId).toBe(c.ride.id);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
