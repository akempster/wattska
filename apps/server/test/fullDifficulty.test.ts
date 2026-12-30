import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DEFAULT_PROFILE, encodeDifficulty, encodeFit, encodeSections, RideEngine, syntheticRoutes } from '@wattska/core';
import { buildApp } from '../src/app.ts';

it('counts a lap at full difficulty towards its achievements, also for a ride saved before they existed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wattska-f-'));
  let app = await buildApp({ dataDir: dir });
  const route = syntheticRoutes().find((r) => r.id === 'valley-beeches-2')!;
  const eng = new RideEngine({ route, profile: DEFAULT_PROFILE, feel: { difficultyPct: 100, minGrade: -0.08, maxGrade: 0.2 } });
  let t = Date.UTC(2026, 11, 22, 9);
  eng.start(t);
  while (eng.distanceM < route.lengthM + 30) {
    t += 250;
    eng.hillsReach = true;
    eng.pushTelemetry({ powerW: 400 }, t);
    eng.tick(t);
  }
  const rec = eng.finish(t);
  const q = new URLSearchParams({ route: route.id, sections: encodeSections(rec.sections!), difficulty: encodeDifficulty(rec.difficulty!) });
  const up = (await app.inject({ method: 'POST', url: `/api/rides?${q}`, headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from(encodeFit(rec)) })).json();
  expect(up.career.newAchievements.map((a: { id: string }) => a.id)).toContain('full-course');
  const full = async () => (await app.inject('/api/career/rides')).json().rides[0].full;
  const first = await full();
  expect(first).toMatchObject({ courses: ['valley-beeches-2'], summits: [] });
  expect(first.ascentM).toBeGreaterThan(50);
  await app.close();

  // As a version without the achievements left it: worked out again from the file.
  const file = join(dir, 'rides.json');
  const rides = JSON.parse(await readFile(file, 'utf8'));
  delete rides[0].facts.fullAscentM;
  await writeFile(file, JSON.stringify(rides));
  app = await buildApp({ dataDir: dir });
  expect(await full()).toEqual(first);
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
