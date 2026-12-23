import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { addWorld, DEFAULT_PROFILE, encodeFit, encodeSections, RideEngine, syntheticRoutes } from '@neutron/core';
import { tinyWorld } from '../../../packages/core/test/tinyWorld.ts';
import { buildApp } from '../src/app.ts';

let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let remove: () => void;
beforeAll(async () => {
  remove = addWorld(tinyWorld());
  dir = await mkdtemp(join(tmpdir(), 'neutron-w-'));
  app = await buildApp({ dataDir: dir });
});
afterAll(async () => {
  await app.close();
  remove();
  await rm(dir, { recursive: true, force: true });
});

it('serves a second world: a ride round it, its Gels, a road to buy, its ghosts and a place', async () => {
  const eng = new RideEngine({ route: syntheticRoutes().find((r) => r.id === 'tiny-loop')!, profile: DEFAULT_PROFILE });
  let now = Date.now() + 1000;
  eng.start(now);
  while (eng.distanceM < 3620) {
    now += 100;
    eng.pushTelemetry({ powerW: 300 }, now);
    eng.tick(now);
  }
  const sections = eng.nav!.sections(eng.distanceM);
  const q = new URLSearchParams({ route: 'tiny-loop', sections: encodeSections(sections) });
  const up = (await app.inject({ method: 'POST', url: `/api/rides?${q}`, headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from(encodeFit(eng.finish(now))) })).json();
  expect(up.earned.firsts).toMatchObject([{ course: 'tiny-loop' }]);

  const v = (await app.inject('/api/exploration')).json();
  expect(v.done).toEqual(['tiny-loop']);
  expect(Object.keys(v.ridden.roads).sort()).toEqual(['tiny-across', 'tiny-north', 'tiny-side']);

  // Its roads are known to the shop: too dear, or not a road at all.
  const unlock = (road: string) => app.inject({ method: 'POST', url: '/api/exploration/unlock', payload: { road } });
  expect([200, 409]).toContain((await unlock('tiny-west')).statusCode);
  expect((await unlock('tiny-north')).statusCode).toBe(400);
  expect((await unlock('mill-lane')).statusCode).not.toBe(400);

  const { ghosts } = (await app.inject('/api/ghosts?route=tiny-loop')).json();
  expect(ghosts).toMatchObject([{ kind: 'pr' }]);
  expect((await app.inject('/api/ghosts?route=free-tiny-world')).json()).toEqual({ ghosts: [] });

  const place = { v: 2, world: 'tiny-world', leg: { road: 'tiny-west', reverse: false }, alongM: 300, at: 5000 };
  expect((await app.inject({ method: 'PUT', url: '/api/world-state', payload: place })).json().place).toEqual(place);
});
