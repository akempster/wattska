/** Linking to OwnHub from Settings (docs/ownhub.md): each rider their own. The token goes in and never comes out. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { OwnHubStatus } from '@neutron/core';
import { OwnHubError } from '../ownhub.ts';
import './context.ts';

export function ownhubRoutes(app: FastifyInstance): void {
  /** Once there are accounts, the owner's link is only for the owner, signed in. */
  const own = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.signedOut) return reply.code(403).send({ error: 'sign in to change this' });
  };

  app.get('/api/ownhub', async (req): Promise<OwnHubStatus> => (req.signedOut ? { linked: false, signIn: true } : req.rider.ownhub.status()));

  app.put('/api/ownhub', { bodyLimit: 4 * 1024, preHandler: own }, async (req, reply) => {
    const { url, token } = (req.body ?? {}) as { url?: unknown; token?: unknown };
    try {
      // Always both: a new address never gets the old token.
      await req.rider.ownhub.link(url, token);
    } catch (e) {
      if (e instanceof OwnHubError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    return req.rider.ownhub.status();
  });

  app.delete('/api/ownhub', { preHandler: own }, async (req) => {
    await req.rider.ownhub.unlink();
    return req.rider.ownhub.status();
  });

  app.post('/api/ownhub/sync', { preHandler: own }, async (req) => {
    req.rider.ownhub.poke();
    return req.rider.ownhub.status();
  });
}
