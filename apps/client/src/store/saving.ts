/** Saving finished rides: to this device first, then the server, retried until it takes. */
import { clockS, decodeFit, encodeDifficulty, encodeFit, encodeSections, ftpTestEstimate, peakHr, type RideRecord, tzMinAt } from '@neutron/core';
import { api } from '../api.ts';
import { BUILD } from '../build.ts';
import { kv } from '../idb.ts';
import { refreshExploration, rideGels } from './exploring.ts';
import { keepPlace, syncPlace, worldPlace } from './freeRide.ts';
import { ghostOffers } from './library.ts';
import { log } from './log.ts';
import { refreshCareer, rememberRide } from './rewards.ts';
import { finished, type FinishedRide, recovery, ride } from './state.ts';

/** The ride as last kept in case of a crash (rides.ts writes it every 10 s). */
const CRASH_COPY = 'active-ride';

/** What goes to the server with a ride's file. Kept beside it, each under `pending-<name>:<id>`. */
type Details = Partial<Record<(typeof DETAILS)[number], string>>;
const DETAILS = ['name', 'route', 'sections', 'difficulty', 'signedout'] as const;

const detailsOf = (r: RideRecord): Details => ({
  name: rideName(r),
  // Workout rides don't count as rides of the route (for ghosts).
  route: r.workout ? undefined : r.routeId,
  sections: !r.workout && r.sections?.length ? encodeSections(r.sections) : undefined,
  difficulty: r.difficulty?.length ? encodeDifficulty(r.difficulty) : undefined,
  signedout: r.signedOut ? '1' : undefined,
});

/** Store a finished ride in the crash copy's place, in one step. If this device can't, the crash copy stays. */
async function store(put: Record<string, unknown>): Promise<boolean> {
  try {
    await kv.change(put, [CRASH_COPY]);
    return true;
  } catch (e) {
    log(`this device could not store the ride: ${(e as Error).message}`);
    return false;
  }
}

/** The server has a ride this device couldn't store: its crash copy would only make a second one. */
async function dropCrashCopy(): Promise<void> {
  if (finished.value?.unstored && finished.value.upload === 'ok') await kv.del(CRASH_COPY);
}

export async function saveRecord(record: RideRecord): Promise<void> {
  if (record.test) return saveTestRide(record);
  const fit = encodeFit(record, { software: BUILD.version });
  const check = decodeFit(fit);
  if (!check.ok) log(`warning: FIT self-check failed: ${check.errors.join('; ')}`);
  const ftpEstimate = ftpTestEstimate(record.workout?.id, record.samples.map((s) => s.powerW ?? 0), clockS(record.samples));
  const hrPeak = peakHr(record.samples.map((s) => s.heartRateBpm));
  const details = detailsOf(record);
  const kept = Object.fromEntries(DETAILS.map((k) => [`pending-${k}:${record.id}`, details[k]]));
  const stored = await store({ ...kept, [`pending-upload:${record.id}`]: fit });
  const fin: FinishedRide = { record, fit, upload: 'pending', ftpEstimate, hrPeak, unstored: !stored };
  finished.value = fin;
  await rememberRide(record).catch((e: Error) => log(`career not kept for offline: ${e.message}`));
  // The journey moves on only with a saved ride: not a discarded one, nor a test ride.
  if (record.place && record.place.at >= (worldPlace.value?.at ?? 0)) {
    keepPlace(record.place);
    void syncPlace();
  }
  await uploadPending(record.id, fit, details);
  await dropCrashCopy();
}

async function keptDetails(id: string): Promise<Details> {
  const d: Details = {};
  for (const k of DETAILS) d[k] = await kv.get<string>(`pending-${k}:${id}`);
  return d;
}

export async function uploadPending(id: string, fit: Uint8Array, details?: Details): Promise<void> {
  try {
    const { name, route: routeId, sections, difficulty, signedout: signedOut } = details ?? (await keptDetails(id));
    const start = decodeFit(fit).startTime;
    const tz = start ? String(tzMinAt(Date.parse(start))) : null;
    const res = await api.uploadRide(fit, { name, route: routeId, sections, difficulty, tz, signedOut });
    await kv.change({}, ['upload', ...DETAILS].map((k) => `pending-${k}:${id}`));
    if (routeId && ghostOffers.value?.routeId === routeId) ghostOffers.value = null; // a new best or last ride
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'ok', serverId: res.ride.id, pbs: res.pbs, career: res.career, earned: res.earned, joins: res.joins };
    // The server has this ride's Gels now.
    if (!ride.value) rideGels.value = { earned: 0, award: null };
    void refreshExploration();
    void refreshCareer();
    log(`ride ${id} uploaded${res.duplicate ? ' (already on server)' : ''}`);
  } catch (e) {
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`upload failed for ${id}: ${(e as Error).message} — will retry`);
  }
}

/**
 * A test ride (simulator or replay) goes to the server's test-ride store, never
 * the ride list: it doesn't count in stats, bests, career or ghosts, and doesn't
 * offer an FTP or max HR from made-up numbers.
 */
async function saveTestRide(record: RideRecord): Promise<void> {
  const fit = encodeFit(record, { software: BUILD.version });
  const stored = await store({ [`pending-test:${record.id}`]: record });
  finished.value = { record, fit, upload: 'pending', unstored: !stored };
  await uploadTestRide(record);
  await dropCrashCopy();
}

export async function uploadTestRide(record: RideRecord): Promise<void> {
  try {
    await api.saveTestRide(record);
    await kv.del(`pending-test:${record.id}`);
    if (finished.value?.record.id === record.id) finished.value = { ...finished.value, upload: 'ok' };
    log(`test ride ${record.id} saved (${record.markers?.length ?? 0} markers)`);
  } catch (e) {
    if (finished.value?.record.id === record.id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`test ride save failed for ${record.id}: ${(e as Error).message} — will retry`);
  }
}

/** Notes typed against the finished test ride's markers: save them with it. */
export async function saveMarkerNotes(notes: Record<number, string>): Promise<void> {
  const f = finished.value;
  if (!f?.record.test || !f.record.markers) return;
  const markers = f.record.markers.map((m) => {
    const out = { ...m };
    const note = notes[m.n]?.trim();
    if (note) out.note = note.slice(0, 500);
    else delete out.note;
    return out;
  });
  const record = { ...f.record, markers };
  finished.value = { ...f, record, upload: 'pending' };
  await kv.set(`pending-test:${record.id}`, record);
  await uploadTestRide(record);
}

function rideName(r: RideRecord): string {
  return r.workout ? `${r.workout.name}` : r.routeName;
}

/** Save a ride recovered after a crash/reload. */
export async function saveRecovered(): Promise<void> {
  const r = recovery.value;
  if (!r) return;
  recovery.value = null;
  await saveRecord(r);
}

export async function discardRecovered(): Promise<void> {
  recovery.value = null;
  await kv.del(CRASH_COPY);
}
