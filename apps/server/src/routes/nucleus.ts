/** Linking to Nucleus from Settings (docs/nucleus.md): each rider their own. The token goes in and never comes out. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { NucleusStatus } from '@neutron/core';
import { NucleusError } from '../nucleus.ts';
import './context.ts';

export function nucleusRoutes(app: FastifyInstance): void {
  /** Once there are accounts, the owner's link is only for the owner, signed in. */
  const own = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.signedOut) return reply.code(403).send({ error: 'sign in to change this' });
  };

  app.get('/api/nucleus', async (req): Promise<NucleusStatus> => (req.signedOut ? { linked: false, signIn: true } : req.rider.nucleus.status()));

  app.put('/api/nucleus', { bodyLimit: 4 * 1024, preHandler: own }, async (req, reply) => {
    const { url, token } = (req.body ?? {}) as { url?: unknown; token?: unknown };
    try {
      // Always both: a new address never gets the old token.
      await req.rider.nucleus.link(url, token);
    } catch (e) {
      if (e instanceof NucleusError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    return req.rider.nucleus.status();
  });

  app.delete('/api/nucleus', { preHandler: own }, async (req) => {
    await req.rider.nucleus.unlink();
    return req.rider.nucleus.status();
  });

  app.post('/api/nucleus/sync', { preHandler: own }, async (req) => {
    req.rider.nucleus.poke();
    return req.rider.nucleus.status();
  });
}
