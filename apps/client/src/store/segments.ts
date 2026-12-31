/** Timed climbs and sprints during a ride: the race against your best, and what to say when one is done. */
import { signal } from '@preact/signals';
import { fmtDuration, LiveSegments, type LiveSegment, type RideEngine, type SegmentBoard } from '@wattska/core';
import { api } from '../api.ts';
import { kv } from '../idb.ts';
import { log } from './log.ts';

const KEY = 'segment-boards';
/** As often as there's a new sample to go by, near enough (ms). */
const CHECK_MS = 500;

/** The segment coming up, under way or just done. */
export const liveSegment = signal<LiveSegment | null>(null);

let segments: LiveSegments | null = null;
let checkedAt = 0;

/** Your best times, kept for a ride started offline. */
export async function refreshSegments(): Promise<SegmentBoard[] | null> {
  try {
    const { segments } = await api.segments();
    await kv.set(KEY, segments);
    return segments;
  } catch {
    return (await kv.get<SegmentBoard[]>(KEY)) ?? null;
  }
}

/** A new ride. With nothing known of earlier ones, segments are still timed, with nothing to race. */
export function startSegments(isCurrent: () => boolean): void {
  segments = null;
  checkedAt = 0;
  liveSegment.value = null;
  void refreshSegments().then((b) => {
    if (isCurrent()) segments = new LiveSegments(b ?? []);
  });
}

/** Called on every tick of the ride. `now` is the ride's clock, `real` the device's. */
export function segmentsOnRide(eng: RideEngine, now: number, real: number): void {
  if (!segments || !eng.nav || eng.state === 'ready' || eng.state === 'finished' || real - checkedAt < CHECK_MS) return;
  checkedAt = real;
  const samples = eng.samplesSince(0);
  const track = { t: samples.map((s) => Math.floor(s.t / 1000)), distanceM: samples.map((s) => s.distanceM), power: samples.map((s) => s.powerW) };
  const { show, finished } = segments.update(eng.nav.world, eng.nav.legList, track, Math.floor(now / 1000));
  for (const r of finished) log(`${r.name}: ${fmtDuration(r.s * 1000)}${r.bestS == null ? ', the first time' : r.rank === 1 ? `, a new best (was ${fmtDuration(r.bestS * 1000)})` : ''}${eng.test ? ' (test ride)' : ''}`);
  liveSegment.value = show?.phase === 'done' && eng.test ? { ...show, test: true } : show;
}
