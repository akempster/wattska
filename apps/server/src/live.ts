import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { isLiveFrame, type LiveFrame } from '@neutron/core';

/** Frames older than this aren't replayed to a screen that connects late. */
const FRESH_MS = 60_000;
const HEARTBEAT_MS = 15_000;

/** Someone on the server who follows the live ride too (the MQTT publisher). */
export interface LiveListener {
  frame(f: LiveFrame): void;
  end(): void;
}

/**
 * The live ride relay: the riding client posts frames, watch screens follow
 * them over Server-Sent Events. One rider, held in memory only; nothing is
 * stored (the saved ride is uploaded as a FIT file at the end as before).
 */
export function registerLive(app: FastifyInstance, listener?: LiveListener): void {
  let latest: { frame: LiveFrame; at: number } | null = null;
  const watchers = new Set<ServerResponse>();

  const send = (res: ServerResponse, event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const broadcast = (event: string, data: unknown) => {
    for (const res of watchers) send(res, event, data);
  };
  const fresh = () => (latest && Date.now() - latest.at < FRESH_MS ? latest : null);

  app.post('/api/live', { bodyLimit: 64 * 1024 }, async (req, reply) => {
    if (!isLiveFrame(req.body)) return reply.code(400).send({ error: 'not a live frame' });
    latest = { frame: req.body, at: Date.now() };
    broadcast('frame', latest.frame);
    listener?.frame(latest.frame);
    return reply.code(204).send();
  });

  // The rider ended or abandoned the ride. Only the current ride can be ended.
  app.delete('/api/live', async (req, reply) => {
    const ride = (req.query as { ride?: string }).ride;
    if (latest && (!ride || latest.frame.snap.rideId === ride)) {
      broadcast('end', { rideId: latest.frame.snap.rideId });
      latest = null;
      listener?.end();
    }
    return reply.code(204).send();
  });

  app.get('/api/live', async () => {
    const l = fresh();
    return { frame: l?.frame ?? null, ageMs: l ? Date.now() - l.at : null, watchers: watchers.size };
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
    const l = fresh();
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
    for (const res of watchers) res.destroy();
    watchers.clear();
  });
}
