import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import './routes/context.ts';

const HEARTBEAT_MS = 15_000;

/**
 * Introduces a domestique (a computer that draws the 3D view for others) to the screens that
 * want its picture. The video goes straight from one to the other; only the few messages that
 * set it up pass through here, and nothing is kept. Each rider has their own, like the live ride.
 */
export function registerDomestique(app: FastifyInstance): void {
  interface Member {
    id: string;
    res: ServerResponse;
  }
  interface Team {
    domestique: Member | null;
    screens: Map<string, Member>;
  }
  const teams = new Map<string, Team>();
  const team = (key: string): Team => {
    let t = teams.get(key);
    if (!t) teams.set(key, (t = { domestique: null, screens: new Map() }));
    return t;
  };
  const send = (m: Member | null | undefined, event: string, data: unknown) => m?.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const tellScreens = (t: Team) => {
    for (const s of t.screens.values()) send(s, 'domestique', { here: !!t.domestique });
  };

  app.get('/api/domestique', async (req) => {
    const t = team(req.rider.key);
    return { here: !!t.domestique, screens: t.screens.size };
  });

  app.get('/api/domestique/stream', (req, reply) => {
    const draws = (req.query as { role?: string }).role === 'domestique';
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const t = team(req.rider.key);
    const me: Member = { id: randomUUID(), res };
    if (draws) {
      // The latest to turn up takes over.
      const old = t.domestique;
      t.domestique = me;
      send(old, 'relieved', {});
      send(me, 'hello', { id: me.id });
    } else {
      t.screens.set(me.id, me);
      send(me, 'hello', { id: me.id });
    }
    if (draws) tellScreens(t);
    else send(me, 'domestique', { here: !!t.domestique });
    const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    beat.unref();
    res.on('close', () => {
      clearInterval(beat);
      if (t.domestique === me) {
        t.domestique = null;
        tellScreens(t);
      }
      if (t.screens.delete(me.id)) send(t.domestique, 'gone', { from: me.id });
    });
  });

  // From a screen to the domestique, or from the domestique to one screen. Ids are only known to those they were given to.
  app.post('/api/domestique/signal', { bodyLimit: 64 * 1024 }, async (req, reply) => {
    const { from, to, data } = (req.body ?? {}) as { from?: unknown; to?: unknown; data?: unknown };
    if (typeof from !== 'string' || !data || typeof data !== 'object') return reply.code(400).send({ error: 'not a signal' });
    const t = team(req.rider.key);
    const out = t.domestique?.id === from ? t.screens.get(String(to)) : t.screens.has(from) ? t.domestique : undefined;
    if (!out) return reply.code(404).send({ error: 'nobody there' });
    send(out, 'signal', { from, data });
    return reply.code(204).send();
  });

  app.addHook('preClose', async () => {
    for (const t of teams.values()) {
      for (const m of [t.domestique, ...t.screens.values()]) m?.res.destroy();
    }
  });
}
