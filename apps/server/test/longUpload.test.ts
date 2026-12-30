import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';

it('answers an upload whose address holds a very long ride', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wattska-l-'));
  const app = await buildApp({ dataDir: dir });
  // Over a real connection: the limit is Node's, on the request's headers.
  const at = await app.listen({ port: 0, host: '127.0.0.1' });
  const sections = Array.from({ length: 200 }, (_, i) => `valley-grand-tour-reversed:${i * 1000}:${i * 1000 + 900}:0:120`).join(';');
  const difficulty = Array.from({ length: 500 }, (_, i) => `${i * 400}:${i % 2 ? 50 : 100}`).join(';');
  const q = new URLSearchParams({ sections, difficulty }).toString();
  expect(q.length).toBeGreaterThan(16 * 1024);
  const r = await fetch(`${at}/api/rides?${q}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(100) });
  expect(r.status).toBe(422); // read, and found not to be a ride
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
