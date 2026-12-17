/** Shared by the route files. */
import { type BuildInfo, parseSemver } from '@neutron/core';
import type { RideIndex } from '../rideIndex.ts';
import type { Store } from '../store.ts';
import type { Exploring } from './exploration.ts';

export const CLIENT_HEADER = 'x-neutron-client';

/** Read the client's version header, if it is a well-formed semver string. */
export function clientVersionOf(headers: Record<string, unknown>): string | undefined {
  const v = headers[CLIENT_HEADER];
  return typeof v === 'string' && v.length <= 80 && parseSemver(v) ? v : undefined;
}

export const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

/** What the route files share: the store, this build, the ride index and exploring. */
export interface Ctx {
  store: Store;
  build: BuildInfo;
  ix: RideIndex;
  ex: Exploring;
}
