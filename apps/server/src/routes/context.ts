/** Shared by the route files. */
import type { FastifyReply } from 'fastify';
import { type BuildInfo, parseSemver } from '@wattska/core';
import type { Rider } from '../riders.ts';

export const CLIENT_HEADER = 'x-wattska-client';
/** From an app loaded before the new name, which may still have rides to send. */
const OLD_CLIENT_HEADER = 'x-neutron-client';

/** Read the client's version header, if it is a well-formed semver string. */
export function clientVersionOf(headers: Record<string, unknown>): string | undefined {
  const v = headers[CLIENT_HEADER] ?? headers[OLD_CLIENT_HEADER];
  return typeof v === 'string' && v.length <= 80 && parseSemver(v) ? v : undefined;
}

export const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

/**
 * An answer from inside `store.inTurn`. Returning `reply` there would keep the next change waiting
 * until this one's answer has been sent, and a phone that has gone might never take it.
 */
export function answer<T>(reply: FastifyReply, status: number, body: T): T {
  void reply.code(status);
  return body;
}

/** What the route files share. Whose data a request is about is `req.rider`, never anything held here. */
export interface Ctx {
  build: BuildInfo;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Whose data this request reads and writes (riders.ts). */
    rider: Rider;
    /** There are accounts, but nobody is signed in: this may not be the owner. False while there are none. */
    signedOut: boolean;
    /** Sent by a signed-in rider, for their own data. */
    signedIn: boolean;
  }
}
