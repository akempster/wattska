import { riderPath, type AccountList, type AccountStatus, type AccountUser } from '@wattska/core';
import { signal } from '@preact/signals';
import { rider } from './rider.ts';
import type { GhostTrack, LiveFrame, RideRecord, TestRideSummary, BuildInfo, Career, CareerDelta, CareerSoFar, FitDetail, FitSummary, JoinOffer, RiderProfile, Route, RouteSummary, SegmentBoard, SegmentResult, Setup, Workout, WorkoutSummary, ExplorationView, RideEarning, WorldPlace, OwnHubStatus } from '@wattska/core';
import { BUILD } from './build.ts';
import type { Trace } from '@wattska/devices';

export interface RideIndexEntry {
  id: string;
  file: string;
  uploadedAt: string;
  name?: string;
  summary: FitSummary;
  curve?: Record<string, number>;
  clientVersion?: string;
  serverVersion?: string;
  /** The two rides it was joined from. */
  joined?: RideIndexEntry[];
}

/** A past ride offered as a ghost, with its thinned track. */
export interface GhostOffer extends GhostTrack {
  rideId: string;
  date?: string;
  distanceM: number;
  movingS: number;
  avgPowerW?: number;
}

export type PersonalBest =
  | { kind: 'power'; durationS: number; value: number; previous: number | null }
  | { kind: 'distance' | 'duration' | 'climb' | 'work'; value: number; previous: number | null };

export type CurveBest = Record<string, { watts: number; rideId: string; date?: string }>;

export interface Bests {
  curve: CurveBest;
  distance: { value: number; rideId: string; date?: string } | null;
  duration: { value: number; rideId: string; date?: string } | null;
  climb: { value: number; rideId: string; date?: string } | null;
  work: { value: number; rideId: string; date?: string } | null;
  rides: number;
}

/** fetch() that tells the server which app build is calling, for its logs and the ride index. */
function call(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-wattska-client', BUILD.version);
  return fetch(riderUrl(input), { ...init, headers }).then((r) => {
    // Refused, not taken for someone else: what's waiting stays on this device until they sign in again.
    const s = rider ? signInAgain : signInFirst;
    s.value = r.status === 401 || (r.ok ? false : s.value);
    return r;
  });
}

/** An API address for whoever this device is signed in as. */
export const riderUrl = (path: string): string => riderPath(rider?.id ?? null, path);
/** The sign-in has run out, or was ended elsewhere. */
export const signInAgain = signal(false);
/** Nobody is signed in, and the server requires it. */
export const signInFirst = signal(false);

/** Accounts themselves aren't any one rider's, so these go straight there. */
const account = <T>(path: string, method = 'GET', body?: unknown): Promise<T> =>
  fetch(`/api/account${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }).then((r) => json<T>(r));

export const accountApi = {
  /** Null: this server has no logins. */
  status: async (): Promise<AccountStatus | null> => {
    const r = await fetch('/api/account', { cache: 'no-store' });
    return r.status === 404 ? null : json<AccountStatus>(r);
  },
  create: (code: string, username: string, password: string) => account<{ user: AccountUser }>('/create', 'POST', { code, username, password }),
  signIn: (username: string, password: string) => account<{ user: AccountUser }>('/sign-in', 'POST', { username, password }),
  reset: (code: string, password: string) => account<{ user: AccountUser }>('/reset', 'POST', { code, password }),
  signOut: () => account('/sign-out', 'POST'),
  changePassword: (current: string, next: string) => account('/password', 'POST', { current, next }),
  riders: () => account<AccountList>('/riders'),
  invite: (note: string) => account<{ code: string }>('/invites', 'POST', { note }),
  cancelInvite: (id: string) => account(`/invites/${id}`, 'DELETE'),
  resetCode: (id: string) => account<{ code: string }>(`/riders/${id}/reset`, 'POST'),
  setBlocked: (id: string, blocked: boolean) => account(`/riders/${id}/blocked`, 'POST', { blocked }),
};

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error + (body.details ? `: ${body.details.join(', ')}` : '');
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

/** Give up on a ride that isn't getting through, to try again later. */
const SEND_TIMEOUT_MS = 120_000;

export const api = {
  /** Send the live ride to watch screens. Small and frequent: no response body. */
  postLive: (frame: LiveFrame) =>
    call('/api/live', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(frame), keepalive: true }).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
    }),
  endLive: (rideId: string) => call(`/api/live?ride=${encodeURIComponent(rideId)}`, { method: 'DELETE', keepalive: true }).then(() => undefined),
  health: () => fetch('/api/health', { cache: 'no-store', headers: { 'x-wattska-client': BUILD.version } }).then((r) => json<{ ok: boolean; version: string; source?: string; build?: BuildInfo }>(r)),
  getProfile: () => call('/api/profile').then((r) => json<{ profile: RiderProfile; isDefault: boolean }>(r)),
  /** `changed`: which fields shared with OwnHub the rider changed (docs/ownhub.md). */
  putProfile: (p: RiderProfile, changed: readonly string[]) =>
    call(`/api/profile?changed=${changed.join(',')}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) }).then(
      (r) => json<{ profile: RiderProfile }>(r),
    ),
  ownhub: () => call('/api/ownhub', { cache: 'no-store' }).then((r) => json<OwnHubStatus>(r)),
  linkOwnHub: (url: string, token: string) =>
    call('/api/ownhub', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, token }) }).then((r) => json<OwnHubStatus>(r)),
  unlinkOwnHub: () => call('/api/ownhub', { method: 'DELETE' }).then((r) => json<OwnHubStatus>(r)),
  syncOwnHub: () => call('/api/ownhub/sync', { method: 'POST' }).then((r) => json<OwnHubStatus>(r)),
  getSetups: () => call('/api/setups').then((r) => json<{ setups: Setup[]; isDefault: boolean }>(r)),
  putSetups: (setups: Setup[]) =>
    call('/api/setups', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ setups }),
    }).then((r) => json<{ setups: Setup[] }>(r)),
  listRoutes: () => call('/api/routes').then((r) => json<{ routes: RouteSummary[] }>(r)),
  getRoute: (id: string) => call(`/api/routes/${encodeURIComponent(id)}`).then((r) => json<Route>(r)),
  importGpx: (text: string, name?: string) =>
    call(`/api/routes${name ? `?name=${encodeURIComponent(name)}` : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/gpx+xml' },
      body: text,
    }).then((r) => json<{ route: RouteSummary }>(r)),
  deleteRoute: (id: string) => call(`/api/routes/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => json(r)),
  /** `about`: what the FIT file can't hold; empty ones are left out. */
  uploadRide: (fit: Uint8Array, about: Partial<Record<'name' | 'route' | 'sections' | 'difficulty' | 'tz' | 'signedOut', string | null>>) =>
    call(`/api/rides?${new URLSearchParams(Object.entries(about).filter((e): e is [string, string] => !!e[1]))}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: fit as Uint8Array<ArrayBuffer>,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }).then((r) => json<{ ride: RideIndexEntry; duplicate: boolean; pbs: PersonalBest[]; career?: CareerDelta; earned?: RideEarning; joins?: JoinOffer | null; segments?: SegmentResult[] }>(r)),
  exploration: () => call('/api/exploration', { cache: 'no-store' }).then((r) => json<ExplorationView>(r)),
  setOpenAll: (openAll: boolean) =>
    call('/api/exploration', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ openAll }) }).then((r) => json<ExplorationView>(r)),
  /** Null when the server turns it down (not enough to pay for it). */
  unlockRoad: (road: string) =>
    call('/api/exploration/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ road }) }).then((r) =>
      r.status === 409 || r.status === 400 ? null : json<ExplorationView>(r),
    ),
  getPlace: () => call('/api/world-state', { cache: 'no-store' }).then((r) => json<{ place: WorldPlace | null }>(r)),
  putPlace: (place: WorldPlace) =>
    call('/api/world-state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(place) }).then((r) =>
      json<{ place: WorldPlace }>(r),
    ),
  ghosts: (routeId: string) =>
    call(`/api/ghosts?route=${encodeURIComponent(routeId)}`).then((r) => json<{ ghosts: GhostOffer[] }>(r)),
  careerRides: () => call('/api/career/rides', { cache: 'no-store' }).then((r) => json<CareerSoFar>(r)),
  segments: () => call('/api/segments', { cache: 'no-store' }).then((r) => json<{ segments: SegmentBoard[] }>(r)),
  career: () => call('/api/career').then((r) => json<Career>(r)),
  rideDetail: (id: string) =>
    call(`/api/rides/${encodeURIComponent(id)}/detail`).then((r) =>
      json<{ ride: RideIndexEntry; detail: FitDetail; allTime: CurveBest; joins: JoinOffer | null }>(r),
    ),
  bests: () => call('/api/stats/bests').then((r) => json<Bests>(r)),
  maxHr: () => call('/api/stats/max-hr').then((r) => json<{ best: { bpm: number; id: string; date?: string } | null }>(r)),
  curve: (days?: number) => call(`/api/stats/curve${days ? `?days=${days}` : ''}`).then((r) => json<{ curve: CurveBest; rides: number }>(r)),
  listWorkouts: () => call('/api/workouts').then((r) => json<{ workouts: WorkoutSummary[] }>(r)),
  getWorkout: (id: string) => call(`/api/workouts/${encodeURIComponent(id)}`).then((r) => json<Workout>(r)),
  importZwo: (text: string) =>
    call('/api/workouts', { method: 'POST', headers: { 'content-type': 'text/xml' }, body: text }).then((r) =>
      json<{ workout: WorkoutSummary }>(r),
    ),
  deleteWorkout: (id: string) => call(`/api/workouts/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => json(r)),
  listRides: () => call('/api/rides').then((r) => json<{ rides: RideIndexEntry[] }>(r)),
  /** Join a ride to the one just before it. */
  joinRide: (id: string) => call(`/api/rides/${encodeURIComponent(id)}/join`, { method: 'POST' }).then((r) => json<{ ride: RideIndexEntry }>(r)),
  splitRide: (id: string) => call(`/api/rides/${encodeURIComponent(id)}/split`, { method: 'POST' }).then((r) => json<{ rides: RideIndexEntry[] }>(r)),
  deleteRide: (id: string) => call(`/api/rides/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => json(r)),
  saveTestRide: (r: RideRecord) =>
    call('/api/test-rides', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...r, app: BUILD.version }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }).then((res) => json<{ ride: TestRideSummary }>(res)),
  listTestRides: () => call('/api/test-rides').then((r) => json<{ rides: TestRideSummary[] }>(r)),
  getTestRide: (id: string) => call(`/api/test-rides/${encodeURIComponent(id)}`).then((r) => json<RideRecord>(r)),
  deleteTestRide: (id: string) => call(`/api/test-rides/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => json(r)),
  uploadTrace: (t: Trace) =>
    call('/api/traces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(t) }).then(
      (r) => json<{ name: string; entries: number }>(r),
    ),
  listTraces: () =>
    call('/api/traces').then((r) => json<{ traces: { name: string; size: number; mtime: number }[] }>(r)),
  getTrace: (name: string) => call(`/api/traces/${encodeURIComponent(name)}`).then((r) => json<Trace>(r)),
};

export function downloadBytes(bytes: Uint8Array | string, filename: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
