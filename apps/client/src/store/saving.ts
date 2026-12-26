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

export async function saveRecord(record: RideRecord): Promise<void> {
  if (record.test) return saveTestRide(record);
  const fit = encodeFit(record, { software: BUILD.version });
  const check = decodeFit(fit);
  if (!check.ok) log(`warning: FIT self-check failed: ${check.errors.join('; ')}`);
  const ftpEstimate = ftpTestEstimate(record.workout?.id, record.samples.map((s) => s.powerW ?? 0), clockS(record.samples));
  const hrPeak = peakHr(record.samples.map((s) => s.heartRateBpm));
  const fin: FinishedRide = { record, fit, upload: 'pending', ftpEstimate, hrPeak };
  await kv.set(`pending-name:${record.id}`, rideName(record));
  // Workout rides don't count as rides of the route (for ghosts).
  if (!record.workout) await kv.set(`pending-route:${record.id}`, record.routeId);
  if (!record.workout && record.sections?.length) await kv.set(`pending-sections:${record.id}`, encodeSections(record.sections));
  if (record.difficulty?.length) await kv.set(`pending-difficulty:${record.id}`, encodeDifficulty(record.difficulty));
  if (record.signedOut) await kv.set(`pending-signedout:${record.id}`, '1');
  finished.value = fin;
  await rememberRide(record);
  // The journey moves on only with a saved ride: not a discarded one, nor a test ride.
  if (record.place && record.place.at >= (worldPlace.value?.at ?? 0)) {
    keepPlace(record.place);
    void syncPlace();
  }
  await kv.set(`pending-upload:${record.id}`, fit);
  await uploadPending(record.id, fit);
}

export async function uploadPending(id: string, fit: Uint8Array): Promise<void> {
  try {
    const name = await kv.get<string>(`pending-name:${id}`);
    const routeId = await kv.get<string>(`pending-route:${id}`);
    const sections = await kv.get<string>(`pending-sections:${id}`);
    const difficulty = await kv.get<string>(`pending-difficulty:${id}`);
    const signedOut = await kv.get<string>(`pending-signedout:${id}`);
    const start = decodeFit(fit).startTime;
    const tz = start ? String(tzMinAt(Date.parse(start))) : null;
    const res = await api.uploadRide(fit, { name, route: routeId, sections, difficulty, tz, signedOut });
    await kv.del(`pending-upload:${id}`);
    await kv.del(`pending-name:${id}`);
    await kv.del(`pending-route:${id}`);
    await kv.del(`pending-sections:${id}`);
    await kv.del(`pending-difficulty:${id}`);
    await kv.del(`pending-signedout:${id}`);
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
  finished.value = { record, fit: encodeFit(record, { software: BUILD.version }), upload: 'pending' };
  await kv.set(`pending-test:${record.id}`, record);
  await uploadTestRide(record);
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
  await kv.del('active-ride');
  await saveRecord(r);
}

export async function discardRecovered(): Promise<void> {
  recovery.value = null;
  await kv.del('active-ride');
}
