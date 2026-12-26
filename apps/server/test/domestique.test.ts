import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';

let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let base: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'neutron-domestique-'));
  app = await buildApp({ dataDir: dir });
  base = await app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

/** Joins as a screen or the domestique; `next` gives the events in the order they come. */
async function join_(role: string) {
  const stop = new AbortController();
  const res = await fetch(`${base}/api/domestique/stream?role=${role}`, { signal: stop.signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  const next = async (): Promise<{ event: string; data: Record<string, unknown> }> => {
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        if (event) return { event, data: JSON.parse(/^data: (.*)$/m.exec(block)![1]!) };
      } else buf += (await reader.read()).value ?? '';
    }
  };
  return { next, leave: () => stop.abort() };
}
const say = (from: unknown, data: unknown, to?: unknown) => app.inject({ method: 'POST', url: '/api/domestique/signal', payload: { from, to, data } as object });

it('introduces a screen to the domestique, both ways, and nobody else', async () => {
  const screen = await join_('screen');
  const sid = (await screen.next()).data.id;
  expect(await screen.next()).toEqual({ event: 'domestique', data: { here: false } });
  expect((await say(sid, { ask: 1 })).statusCode).toBe(404);

  const dom = await join_('domestique');
  const did = (await dom.next()).data.id;
  expect(await screen.next()).toEqual({ event: 'domestique', data: { here: true } });
  const other = await join_('screen');
  const oid = (await other.next()).data.id;

  expect((await say(sid, { ask: 1 })).statusCode).toBe(204);
  expect(await dom.next()).toEqual({ event: 'signal', data: { from: sid, data: { ask: 1 } } });
  expect((await say(did, { offer: 'x' }, sid)).statusCode).toBe(204);
  expect(await screen.next()).toEqual({ event: 'signal', data: { from: did, data: { offer: 'x' } } });

  // A screen only ever reaches the domestique, whoever it names; a stranger reaches nobody.
  await say(oid, { hello: 1 }, sid);
  expect(await dom.next()).toEqual({ event: 'signal', data: { from: oid, data: { hello: 1 } } });
  expect((await say('made-up', { ask: 1 }, did)).statusCode).toBe(404);
  expect((await say(sid, 'text')).statusCode).toBe(400);

  // A second domestique takes over from the first.
  const dom2 = await join_('domestique');
  await dom2.next();
  expect((await dom.next()).event).toBe('relieved');
  dom.leave();
  await expect.poll(async () => (await app.inject('/api/domestique')).json()).toEqual({ here: true, screens: 2 });
  dom2.leave();
  expect(await screen.next()).toEqual({ event: 'domestique', data: { here: true } });
  expect(await screen.next()).toEqual({ event: 'domestique', data: { here: false } });
  screen.leave();
  other.leave();
});
