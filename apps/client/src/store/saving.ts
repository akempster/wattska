/** Saving finished rides: to this device first, then the server (sending.ts). */
import { clockS, decodeFit, encodeFit, ftpTestEstimate, peakHr, type RideRecord, testHeldBack } from '@neutron/core';
import { BUILD } from '../build.ts';
import { kv } from '../idb.ts';
import { keepPlace, syncPlace, worldPlace } from './freeRide.ts';
import { log } from './log.ts';
import { rememberRide } from './rewards.ts';
import { CRASH_COPY, DETAILS, detailsOf, sendRide, sendTestRide } from './sending.ts';
import { finished, type FinishedRide, recovery } from './state.ts';

/** Store a finished ride in the crash copy's place, in one step. If this device can't, the crash copy stays. */
async function store(id: string, put: Record<string, unknown>): Promise<boolean> {
  try {
    await kv.change(put, [CRASH_COPY, UNFINISHED + id]);
    return true;
  } catch (e) {
    log(`this device could not store the ride: ${(e as Error).message}`);
    return false;
  }
}

export async function saveRecord(record: RideRecord): Promise<void> {
  if (record.test) return saveTestRide(record);
  const fit = encodeFit(record, { software: BUILD.version });
  const check = decodeFit(fit);
  if (!check.ok) log(`warning: FIT self-check failed: ${check.errors.join('; ')}`);
  const ftpEstimate = testHeldBack(record.workout) ? null : ftpTestEstimate(record.workout?.id, record.samples.map((s) => s.powerW ?? 0), clockS(record.samples));
  const hrPeak = peakHr(record.samples.map((s) => s.heartRateBpm));
  const details = detailsOf(record);
  const kept = Object.fromEntries(DETAILS.map((k) => [`pending-${k}:${record.id}`, details[k]]));
  const stored = await store(record.id, { ...kept, [`pending-upload:${record.id}`]: fit });
  const fin: FinishedRide = { record, fit, upload: 'pending', ftpEstimate, hrPeak, unstored: !stored };
  finished.value = fin;
  await rememberRide(record).catch((e: Error) => log(`career not kept for offline: ${e.message}`));
  // The journey moves on only with a saved ride: not a discarded one, nor a test ride.
  if (record.place && record.place.at >= (worldPlace.value?.at ?? 0)) {
    keepPlace(record.place);
    void syncPlace();
  }
  await sendRide(record, fit);
}

/**
 * A test ride (simulator or replay) goes to the server's test-ride store, never
 * the ride list: it doesn't count in stats, bests, career or ghosts, and doesn't
 * offer an FTP or max HR from made-up numbers.
 */
async function saveTestRide(record: RideRecord): Promise<void> {
  const fit = encodeFit(record, { software: BUILD.version });
  const stored = await store(record.id, { [`pending-test:${record.id}`]: record });
  finished.value = { record, fit, upload: 'pending', unstored: !stored };
  await sendTestRide(record);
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
  await sendTestRide(record);
}

// ------------------------------------------------------------ rides cut short by a crash
/** Unfinished rides, each until it's saved or discarded: the next ride's crash copy would overwrite the last one's. */
const UNFINISHED = 'unfinished:';

/** At the start: put a crash copy aside, and offer the oldest ride still to be decided on. */
export async function findUnfinished(): Promise<void> {
  const active = await kv.get<RideRecord>(CRASH_COPY);
  let aside = true;
  if (active?.samples.length) aside = await kv.change({ [UNFINISHED + active.id]: active }, [CRASH_COPY]).then(() => true, () => false);
  await offerUnfinished();
  if (!aside && !recovery.value) recovery.value = active!;
}

async function offerUnfinished(): Promise<void> {
  const found: RideRecord[] = [];
  for (const k of await kv.keys().catch(() => [])) {
    const r = k.startsWith(UNFINISHED) ? await kv.get<RideRecord>(k) : undefined;
    if (r) found.push(r);
  }
  recovery.value = found.sort((a, b) => a.startedAt - b.startedAt)[0] ?? null;
}

/** Save a ride recovered after a crash or reload, then offer the next. */
export async function saveRecovered(): Promise<void> {
  const r = recovery.value;
  if (!r) return;
  recovery.value = null;
  await saveRecord(r);
  if (!finished.value?.unstored) await offerUnfinished();
}

export async function discardRecovered(): Promise<void> {
  const r = recovery.value;
  if (!r) return;
  recovery.value = null;
  await kv.change({}, [CRASH_COPY, UNFINISHED + r.id]);
  await offerUnfinished();
}
