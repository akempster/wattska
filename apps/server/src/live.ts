import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { isLiveFrame, type LiveFrame } from '@wattska/core';
import { HOME } from './riders.ts';
import './routes/context.ts';

/** Frames older than this aren't replayed to a screen that connects late. */
const FRESH_MS = 60_000;
const HEARTBEAT_MS = 15_000;

/** Someone on the server who follows the home rider's live ride too (the MQTT publisher: there's one set of sensors). */
export interface LiveListener {
  frame(f: LiveFrame): void;
  end(): void;
}

/**
 * The live ride relay: the riding client posts frames, watch screens follow
 * them over Server-Sent Events. One ride for each rider, held in memory only; nothing is
 * stored (the saved ride is uploaded as a FIT file at the end as before).
 */
export function registerLive(app: FastifyInstance, listener?: LiveListener): void {
  interface Channel {
    latest: { frame: LiveFrame; at: number } | null;
    watchers: Set<ServerResponse>;
  }
  const channels = new Map<string, Channel>();
  const channel = (key: string): Channel => {
    let c = channels.get(key);
    if (!c) channels.set(key, (c = { latest: null, watchers: new Set() }));
    return c;
  };

  const send = (res: ServerResponse, event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const broadcast = (c: Channel, event: string, data: unknown) => {
    for (const res of c.watchers) send(res, event, data);
  };
  const fresh = ({ latest }: Channel) => (latest && Date.now() - latest.at < FRESH_MS ? latest : null);

  app.post('/api/live', { bodyLimit: 64 * 1024 }, async (req, reply) => {
    if (!isLiveFrame(req.body)) return reply.code(400).send({ error: 'not a live frame' });
    const c = channel(req.rider.key);
    c.latest = { frame: req.body, at: Date.now() };
    broadcast(c, 'frame', req.body);
    if (req.rider.key === HOME) listener?.frame(req.body);
    return reply.code(204).send();
  });

  // The rider ended or abandoned the ride. Only the current ride can be ended.
  app.delete('/api/live', async (req, reply) => {
    const ride = (req.query as { ride?: string }).ride;
    const c = channel(req.rider.key);
    if (c.latest && (!ride || c.latest.frame.snap.rideId === ride)) {
      broadcast(c, 'end', { rideId: c.latest.frame.snap.rideId });
      c.latest = null;
      if (req.rider.key === HOME) listener?.end();
    }
    return reply.code(204).send();
  });

  app.get('/api/live', async (req) => {
    const c = channel(req.rider.key);
    const l = fresh(c);
    return { frame: l?.frame ?? null, ageMs: l ? Date.now() - l.at : null, watchers: c.watchers.size };
  });

  app.get('/api/live/stream', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Ask reverse proxies not to buffer the stream.
      'x-accel-buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const { watchers } = channel(req.rider.key);
    const l = fresh(channel(req.rider.key));
    if (l) send(res, 'frame', l.frame);
    watchers.add(res);
    const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    beat.unref();
    res.on('close', () => {
      clearInterval(beat);
      watchers.delete(res);
    });
  });

  // Open streams would otherwise keep the server from shutting down.
  app.addHook('preClose', async () => {
    for (const { watchers } of channels.values()) {
      for (const res of watchers) res.destroy();
      watchers.clear();
    }
  });
}
