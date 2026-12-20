import type { GhostTrack, LiveFrame, RideRecord, TestRideSummary, BuildInfo, Career, CareerDelta, CareerSoFar, FitDetail, FitSummary, JoinOffer, RiderProfile, Route, RouteSummary, Setup, Workout, WorkoutSummary, ExplorationView, RideEarning, WorldPlace } from '@neutron/core';
import { BUILD } from './build.ts';
import type { Trace } from '@neutron/devices';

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
  headers.set('x-neutron-client', BUILD.version);
  return fetch(input, { ...init, headers });
}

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

export const api = {
  /** Send the live ride to watch screens. Small and frequent: no response body. */
  postLive: (frame: LiveFrame) =>
    call('/api/live', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(frame), keepalive: true }).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
    }),
  endLive: (rideId: string) => call(`/api/live?ride=${encodeURIComponent(rideId)}`, { method: 'DELETE', keepalive: true }).then(() => undefined),
  health: () => call('/api/health', { cache: 'no-store' }).then((r) => json<{ ok: boolean; version: string; build?: BuildInfo }>(r)),
  getProfile: () => call('/api/profile').then((r) => json<{ profile: RiderProfile; isDefault: boolean }>(r)),
  putProfile: (p: RiderProfile) =>
    call('/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) }).then(
      (r) => json<{ profile: RiderProfile }>(r),
    ),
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
  uploadRide: (fit: Uint8Array, about: Partial<Record<'name' | 'route' | 'sections' | 'difficulty' | 'tz', string | null>>) =>
    call(`/api/rides?${new URLSearchParams(Object.entries(about).filter((e): e is [string, string] => !!e[1]))}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: fit as Uint8Array<ArrayBuffer>,
    }).then((r) => json<{ ride: RideIndexEntry; duplicate: boolean; pbs: PersonalBest[]; career?: CareerDelta; earned?: RideEarning; joins?: JoinOffer | null }>(r)),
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
