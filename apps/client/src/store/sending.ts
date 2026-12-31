/** Sending saved rides to the server: at once, then again until it takes them. */
import { decodeFit, encodeDifficulty, encodeSections, type RideRecord, tzMinAt } from '@wattska/core';
import { api } from '../api.ts';
import { kv } from '../idb.ts';
import { refreshExploration, rideGels } from './exploring.ts';
import { ghostOffers } from './library.ts';
import { log } from './log.ts';
import { refreshCareer } from './rewards.ts';
import { refreshSegments } from './segments.ts';
import { CRASH_COPY, RIDE, UNFINISHED } from './rideKeys.ts';
import { checkServer } from './server.ts';
import { finished, ride } from './state.ts';

/** What goes to the server with a ride's file. Kept beside it, each under `pending-<name>:<id>`. */
export type Details = Partial<Record<(typeof DETAILS)[number], string>>;
export const DETAILS = ['name', 'route', 'sections', 'difficulty', 'signedout'] as const;

export const detailsOf = (r: RideRecord): Details => ({
  name: rideName(r),
  // Workout rides don't count as rides of the route (for ghosts).
  route: r.workout ? undefined : r.routeId,
  sections: !r.workout && r.sections?.length ? encodeSections(r.sections) : undefined,
  difficulty: r.difficulty?.length ? encodeDifficulty(r.difficulty) : undefined,
  signedout: r.signedOut ? '1' : undefined,
});

function rideName(r: RideRecord): string {
  return r.workout ? `${r.workout.name}` : r.routeName;
}

/** One at a time, so the same ride is never sent twice at once. */
let sending: Promise<unknown> = Promise.resolve();
function inTurn(f: () => Promise<void>): Promise<void> {
  const p = sending.then(f, f);
  sending = p.catch(() => {});
  return p;
}

/** Send a ride just finished. */
export const sendRide = (r: RideRecord, fit: Uint8Array): Promise<void> =>
  inTurn(async () => {
    retryMs = FIRST_RETRY_MS;
    await upload(r.id, fit, detailsOf(r));
    await dropCrashCopy();
  }).finally(() => void retryLater());
export const sendTestRide = (r: RideRecord): Promise<void> =>
  inTurn(async () => {
    await uploadTest(r);
    await dropCrashCopy();
  }).finally(() => void retryLater());

// ------------------------------------------------------------ trying again
const FIRST_RETRY_MS = 15_000;
const LAST_RETRY_MS = 5 * 60_000;
let retryMs = FIRST_RETRY_MS;
let timer: ReturnType<typeof setTimeout> | undefined;

const TEST = 'pending-test:';
const waitingKeys = async () => (await kv.keys().catch(() => [])).filter((k) => k.startsWith(RIDE) || k.startsWith(TEST));
/** Finished, not on the server, and never stored here: only the summary on screen has it. */
const unstored = () => (finished.value?.unstored && finished.value.upload === 'error' ? finished.value : null);

/** While anything waits, try again: after 15 s, then twice as long each time, up to every 5 minutes. */
async function retryLater(): Promise<void> {
  const waiting = unstored() != null || (await waitingKeys()).length > 0;
  clearTimeout(timer);
  if (!waiting) {
    retryMs = FIRST_RETRY_MS;
    return;
  }
  timer = setTimeout(() => void sendWaiting(), retryMs);
  retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
}

/** Send whatever is waiting, if the server answers. Not during a ride: that comes first, and its end tries again. */
export async function sendWaiting(): Promise<void> {
  try {
    if (ride.value || (!unstored() && !(await waitingKeys()).length)) return;
    if (!(await checkServer())) return;
    await inTurn(async () => {
      // Read in turn: one may have been sent, or its notes changed, while this waited.
      for (const k of await waitingKeys()) {
        if (ride.value) return;
        if (k.startsWith(TEST)) {
          const r = await kv.get<RideRecord>(k);
          if (r) await uploadTest(r);
        } else {
          const fit = await kv.get<Uint8Array>(k);
          const id = k.slice(RIDE.length);
          if (fit) await upload(id, fit, await keptDetails(id));
        }
      }
      const f = unstored();
      if (f) await (f.record.test ? uploadTest(f.record) : upload(f.record.id, f.fit, detailsOf(f.record)));
      await dropCrashCopy();
    });
  } finally {
    await retryLater();
  }
}

/** Also try as soon as the network is back or the app is looked at again. */
export function keepSending(): void {
  window.addEventListener('online', () => void sendWaiting());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sendWaiting();
  });
}

// ------------------------------------------------------------ sending one
/** The server has a ride this device couldn't store: its crash copy would only make a second one. */
async function dropCrashCopy(): Promise<void> {
  if (finished.value?.unstored && finished.value.upload === 'ok') await kv.change({}, [CRASH_COPY, UNFINISHED + finished.value.record.id]);
}

async function keptDetails(id: string): Promise<Details> {
  const d: Details = {};
  for (const k of DETAILS) d[k] = await kv.get<string>(`pending-${k}:${id}`);
  return d;
}

async function upload(id: string, fit: Uint8Array, details: Details): Promise<void> {
  try {
    const { name, route: routeId, sections, difficulty, signedout: signedOut } = details;
    const start = decodeFit(fit).startTime;
    const tz = start ? String(tzMinAt(Date.parse(start))) : null;
    const res = await api.uploadRide(fit, { name, route: routeId, sections, difficulty, tz, signedOut });
    await kv.change({}, ['upload', ...DETAILS].map((k) => `pending-${k}:${id}`));
    if (routeId && ghostOffers.value?.routeId === routeId) ghostOffers.value = null; // a new best or last ride
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'ok', serverId: res.ride.id, pbs: res.pbs, career: res.career, earned: res.earned, joins: res.joins, segments: res.segments };
    // The server has this ride's Gels now.
    if (!ride.value) rideGels.value = { earned: 0, award: null };
    void refreshExploration();
    void refreshCareer();
    void refreshSegments();
    log(`ride ${id} uploaded${res.duplicate ? ' (already on server)' : ''}`);
  } catch (e) {
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`upload failed for ${id}: ${(e as Error).message} (will retry)`);
  }
}

async function uploadTest(record: RideRecord): Promise<void> {
  try {
    await api.saveTestRide(record);
    await kv.del(`pending-test:${record.id}`);
    if (finished.value?.record.id === record.id) finished.value = { ...finished.value, upload: 'ok' };
    log(`test ride ${record.id} saved (${record.markers?.length ?? 0} markers)`);
  } catch (e) {
    if (finished.value?.record.id === record.id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`test ride save failed for ${record.id}: ${(e as Error).message} (will retry)`);
  }
}
